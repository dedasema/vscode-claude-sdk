import * as vscode from "vscode";
import { mkdirSync } from "node:fs";
import * as path from "node:path";
import { ClaudeAgentProvider } from "./provider";
import { FeedbackTreeProvider } from "./feedbackView";
import { feedbackUrl, type FeedbackKind } from "./feedback";
import { accountDirectory, accountEnvironment, API_KEY_PREFIX, parseAccounts } from "./accounts";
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
  const readAccounts = () => parseAccounts(config().get<unknown>("accounts", []), (message) => log.warn(message));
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
  const accountCommands = createAccountCommands({
    accounts: () => accounts,
    pick: async (choices) => (await vscode.window.showQuickPick(
      choices.map((account) => ({ label: account.label, description: account.id, account })),
      { placeHolder: "Choose a Claude account" },
    ))?.account,
    promptForKey: () => vscode.window.showInputBox({ prompt: "Anthropic API key", password: true, ignoreFocusOut: true }),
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

  ctx.subscriptions.push(
    provider,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("claudeSdkCopilot.accounts")) {
        accounts = readAccounts();
        provider.refreshModels();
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
      provider.refreshModels();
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
