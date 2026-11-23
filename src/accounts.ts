import * as path from "node:path";

export interface NamedAccount {
  id: string;
  label: string;
  auth: "apiKey" | "subscription";
}

type DefaultAccount = { id: "default"; label: "Default"; auth: "inherited" };
export type Account = DefaultAccount | NamedAccount;
const DEFAULT_ACCOUNT: DefaultAccount = { id: "default", label: "Default", auth: "inherited" };

export function parseAccounts(raw: unknown, warn: (message: string) => void = () => {}): Account[] {
  const accounts: Account[] = [DEFAULT_ACCOUNT];
  if (!Array.isArray(raw)) {
    warn("Ignoring invalid claudeSdkCopilot.accounts: expected an array.");
    return accounts;
  }
  const seen = new Set<string>([DEFAULT_ACCOUNT.id]);
  for (const [index, entry] of raw.entries()) {
    const { id, label, auth } = entry && typeof entry === "object" ? entry : {};
    if (Object.keys(entry ?? {}).some((key) => key !== "id" && key !== "label" && key !== "auth")
      || typeof id !== "string" || id.length < 1 || id.length > 32 || /[^a-z0-9-]/.test(id) || seen.has(id)
      || typeof label !== "string" || !label.trim() || (auth !== "apiKey" && auth !== "subscription")) {
      warn(`Ignoring invalid claudeSdkCopilot.accounts entry at index ${index}.`);
      continue;
    }
    seen.add(id);
    accounts.push({ id, label: label.trim(), auth });
  }
  return accounts;
}

const AUTH_ENV = new Set(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"]);
export const API_KEY_PREFIX = "accounts.apiKey.";
export const accountSecretKey = (id: string) => `${API_KEY_PREFIX}${id}`;
export const accountDirectory = (storage: string, account: NamedAccount) => path.join(storage, "accounts", account.id);

export function namedAccountEnvironment(account: NamedAccount, inherited: NodeJS.ProcessEnv, storage: string): NodeJS.ProcessEnv {
  return {
    ...Object.fromEntries(Object.entries(inherited).filter(([key]) => !AUTH_ENV.has(key.toUpperCase()))),
    CLAUDE_CONFIG_DIR: accountDirectory(storage, account),
  };
}

export async function accountEnvironment(
  account: Account,
  inherited: NodeJS.ProcessEnv,
  storage: string,
  getSecret: (key: string) => Thenable<string | undefined>,
): Promise<NodeJS.ProcessEnv> {
  if (account.auth === "inherited") return { ...inherited };
  const env = namedAccountEnvironment(account, inherited, storage);
  if (account.auth === "apiKey") {
    const key = await getSecret(accountSecretKey(account.id));
    if (!key) throw new Error(`No API key for Claude account '${account.id}'. Run claudeSdkCopilot.setApiKey (Claude SDK Copilot: Set API Key).`);
    env.ANTHROPIC_API_KEY = key;
  }
  return env;
}
