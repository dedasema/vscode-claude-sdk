import type { TerminalOptions } from "vscode";
import { accountDirectory, accountSecretKey, namedAccountEnvironment, type Account, type NamedAccount } from "./accounts";

interface Host {
  accounts(): readonly Account[];
  pick(accounts: readonly NamedAccount[]): Thenable<NamedAccount | undefined>;
  promptForKey(): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  remove(key: string): Thenable<void>;
  notify(message: string): void;
  makeDirectory(directory: string): void;
  openTerminal(options: TerminalOptions): void;
  storage: string;
  cwd: string;
  executable(): string;
  inherited(): NodeJS.ProcessEnv;
}

export function createAccountCommands(host: Host) {
  async function choose(auth: NamedAccount["auth"]) {
    const accounts = host.accounts().filter((account): account is NamedAccount => account.auth === auth);
    if (!accounts.length) {
      host.notify(`Add a ${auth} account in claudeSdkCopilot.accounts first.`);
      return;
    }
    return host.pick(accounts);
  }

  function signInAccount(account: NamedAccount): void {
    const executable = host.executable();
    host.makeDirectory(accountDirectory(host.storage, account));
    host.openTerminal({
      name: `Claude Login: ${account.label}`,
      shellPath: executable,
      shellArgs: ["auth", "login"],
      cwd: host.cwd,
      strictEnv: true,
      env: namedAccountEnvironment(account, host.inherited(), host.storage),
    });
  }

  return {
    async setApiKey() {
      const account = await choose("apiKey");
      if (!account) return;
      const value = (await host.promptForKey())?.trim();
      if (value) await host.store(accountSecretKey(account.id), value);
    },
    async clearApiKey() {
      const account = await choose("apiKey");
      if (account) await host.remove(accountSecretKey(account.id));
    },
    async signIn() {
      const account = await choose("subscription");
      if (!account) return;
      signInAccount(account);
    },
    signInAccount,
  };
}
