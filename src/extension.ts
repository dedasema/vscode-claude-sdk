import * as vscode from "vscode";
import { mkdirSync } from "node:fs";
import * as path from "node:path";
import { ClaudeAgentProvider } from "./provider";
import { FeedbackTreeProvider } from "./feedbackView";
import { feedbackUrl, type FeedbackKind } from "./feedback";
import { accountDirectory, accountEnvironment, accountSecretKey, API_KEY_PREFIX, parseAccounts } from "./accounts";
import { addAccount, generateAccountId, readManagedAccounts, saveManagedAccount } from "./addAccount";
import { createAccountCommands } from "./accountCommands";
import { resolveClaudeExecutable } from "./claudeExecutable";

export function activate(ctx: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Claude SDK Copilot", { log: true });
  ctx.subscriptions.push(log);

  // Dedicated empty directory so the agent never works in a user's project by accident.
  const storage = ctx.globalStorageUri.fsPath;
  const workDir = path.join(storage, "agent-cwd");
  mkdirSync(workDir, { recursive: true });

  const config = () => vscode.workspace.getConfiguration("claudeSdkCopilot");
  const profiles = path.join(storage, "account-profiles");
  const warn = (message: string) => log.warn(message);
  const readConfiguredAccounts = () => parseAccounts(config().get<unknown>("accounts", []), warn);
  let configured = readConfiguredAccounts();
  const readAccounts = () => {
    const ids = new Set(configured.map(({ id }) => id));
    try {
      return [...configured, ...parseAccounts(readManagedAccounts(profiles, warn), warn).filter(({ id }) => !ids.has(id))];
    } catch {
      warn("Could not read local account profiles. Showing accounts from User settings only.");
      return configured;
    }
  };
  try {
    mkdirSync(profiles, { recursive: true, mode: 0o700 });
  } catch {
    // Manual accounts still work; adding a local account reports storage errors.
  }
  let accounts = readAccounts();
  const executable = () => resolveClaudeExecutable(
    config().get<string>("claudeExecutablePath", ""),
    process.env.PATH,
    process.platform,
    { localAppData: process.env.LOCALAPPDATA },
  );
  const provider = new ClaudeAgentProvider(workDir, log, () => ({
    claudePath: executable(),
    effort: config().get<string>("effort", ""),
  }), () => accounts, async (account) => {
    const env = await accountEnvironment(account, process.env, storage, (key) => ctx.secrets.get(key));
    if (account.auth !== "inherited") mkdirSync(accountDirectory(storage, account), { recursive: true, mode: 0o700 });
    return env;
  });
  const promptForKey = () => vscode.window.showInputBox({ prompt: "Anthropic API key", password: true, ignoreFocusOut: true });
  const accountCommands = createAccountCommands({
    accounts: () => accounts,
    pick: async (choices) => (await vscode.window.showQuickPick(
      choices.map((account) => ({ label: account.label, description: account.id, account })),
      { placeHolder: "Choose a Claude account" },
    ))?.account,
    promptForKey,
    store: (key, value) => ctx.secrets.store(key, value),
    remove: (key) => ctx.secrets.delete(key),
    notify: (message) => { void vscode.window.showInformationMessage(message); },
    makeDirectory: (directory) => { mkdirSync(directory, { recursive: true, mode: 0o700 }); },
    openTerminal: (options) => vscode.window.createTerminal(options).show(),
    storage,
    cwd: workDir,
    executable,
    inherited: () => process.env,
  });

  const refreshAccounts = () => {
    accounts = readAccounts();
    provider.refreshModels();
  };
  try {
    for (const pattern of ["*.json", "*.profile/record.json"]) {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(profiles, pattern));
      ctx.subscriptions.push(watcher, watcher.onDidCreate(refreshAccounts));
    }
    refreshAccounts();
  } catch {
    warn("Could not monitor local account profiles. Use Refresh Models to reload them manually.");
  }
  let managing = false;
  // Refresh only after the credential step, so a new account is never offered without its key.
  const addAccountFromMenu = async (): Promise<void> => {
    try {
      await addAccount({
        label: () => vscode.window.showInputBox({ prompt: "Account name shown in Copilot", validateInput: (value) => value.trim() ? undefined : "Enter an account name." }),
        id: generateAccountId,
        auth: async () => (await vscode.window.showQuickPick([
          { label: "API Key (recommended)", auth: "apiKey" as const },
          { label: "Claude Subscription", auth: "subscription" as const },
        ], { placeHolder: "Choose how this account signs in" }))?.auth,
        promptForKey,
        read: readAccounts,
        write: async (account) => {
          mkdirSync(profiles, { recursive: true, mode: 0o700 });
          saveManagedAccount(profiles, account);
        },
        storeKey: (account, key) => ctx.secrets.store(accountSecretKey(account.id), key),
        signIn: accountCommands.signInAccount,
        notify: (message) => { void vscode.window.showErrorMessage(message); },
      });
    } finally {
      refreshAccounts();
    }
  };
  async function manageAccounts(): Promise<void> {
    if (managing) return;
    managing = true;
    try {
      const actions = [
        { label: "Add Account…", run: addAccountFromMenu },
        { label: "Set API Key…", run: accountCommands.setApiKey },
        { label: "Clear API Key…", run: accountCommands.clearApiKey },
        { label: "Sign In to Subscription…", run: accountCommands.signIn },
        { label: "Show Diagnostic Output", run: () => log.show() },
      ];
      const choice = await vscode.window.showQuickPick(actions, { placeHolder: "Manage Claude accounts" });
      await choice?.run();
    } catch {
      void vscode.window.showErrorMessage("Could not complete the account action. Check the Claude SDK Copilot output and try again.");
    } finally {
      managing = false;
    }
  }

  ctx.subscriptions.push(
    provider,
    vscode.commands.registerCommand("claudeSdkCopilot.manageAccounts", manageAccounts),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("claudeSdkCopilot.accounts")) {
        configured = readConfiguredAccounts();
        refreshAccounts();
      }
    }),
    ctx.secrets.onDidChange(({ key }) => {
      if (key.startsWith(API_KEY_PREFIX)) provider.refreshModels();
    }),
    vscode.commands.registerCommand("claudeSdkCopilot.setApiKey", accountCommands.setApiKey),
    vscode.commands.registerCommand("claudeSdkCopilot.clearApiKey", accountCommands.clearApiKey),
    vscode.commands.registerCommand("claudeSdkCopilot.signIn", accountCommands.signIn),
    vscode.lm.registerLanguageModelChatProvider("claude-sdk-copilot", provider),
    vscode.window.createTreeView("claudeSdkCopilot.feedback", {
      treeDataProvider: new FeedbackTreeProvider(),
    }),
    vscode.commands.registerCommand("claudeSdkCopilot.manage", () => log.show()),
    vscode.commands.registerCommand("claudeSdkCopilot.refreshModels", () => {
      refreshAccounts();
      log.info("Model list refresh requested");
    }),
    vscode.commands.registerCommand("claudeSdkCopilot.reportBug", () => reportFeedback(ctx, "bug")),
    vscode.commands.registerCommand("claudeSdkCopilot.requestFeature", () => reportFeedback(ctx, "feature")),
  );
}

export function deactivate(): void {}

// Show exactly what will be sent, then open the issue form. Submission stays with the user.
async function reportFeedback(ctx: vscode.ExtensionContext, kind: FeedbackKind): Promise<void> {
  const bugsUrl = ctx.extension.packageJSON.bugs?.url as string | undefined;
  if (!bugsUrl) {
    void vscode.window.showErrorMessage("No feedback destination configured.");
    return;
  }
  const info = {
    extensionVersion: ctx.extension.packageJSON.version as string,
    vscodeVersion: vscode.version,
    platform: process.platform,
    arch: process.arch,
  };
  const url = feedbackUrl(bugsUrl, kind, info);
  const choice = await vscode.window.showInformationMessage(
    `Open the issue form with this metadata only?\n\n${url}`,
    { modal: true },
    "Open Issue Form",
  );
  if (choice === "Open Issue Form") {
    await vscode.env.openExternal(vscode.Uri.parse(url));
  }
}
