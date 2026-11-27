import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync, type Dirent } from "node:fs";
import { join } from "node:path";
import type { NamedAccount } from "./accounts";

interface AddAccountHost {
  label(): PromiseLike<string | undefined>;
  id(): string;
  auth(): PromiseLike<NamedAccount["auth"] | undefined>;
  promptForKey(): PromiseLike<string | undefined>;
  read(): unknown;
  write(account: NamedAccount): PromiseLike<void>;
  storeKey(account: NamedAccount, value: string): PromiseLike<void>;
  signIn(account: NamedAccount): void;
  notify(message: string): void;
}

export function generateAccountId(uuid = randomUUID()): string {
  return uuid.replaceAll("-", "");
}

function accountIdError(id: string, entries: readonly unknown[]): string | undefined {
  if (!id.length || id.length > 32 || /[^a-z0-9-]/.test(id) || id === "default") {
    return "Use 1–32 lowercase letters, digits, or hyphens. The ID 'default' is reserved.";
  }
  if (entries.some((entry) => entry && typeof entry === "object" && "id" in entry && entry.id === id)) {
    return "An account already uses this ID.";
  }
}

export async function addAccount(host: AddAccountHost): Promise<void> {
  const label = (await host.label())?.trim();
  if (!label) return;
  const id = host.id();

  const check = (entries: unknown): entries is unknown[] => {
    const error = Array.isArray(entries)
      ? accountIdError(id, entries)
      : "The user accounts setting must be an array before adding another account.";
    if (!error) return true;
    host.notify(error);
    return false;
  };
  if (!check(host.read())) return;
  const auth = await host.auth();
  if (!auth) return;
  const key = auth === "apiKey" ? (await host.promptForKey())?.trim() : undefined;
  if (auth === "apiKey" && !key) return;

  // Recheck visible IDs; storage also rejects a concurrent claim to the same ID.
  const entries = host.read();
  if (!check(entries)) return;
  const account = { id, label, auth };
  try {
    await host.write(account);
  } catch {
    host.notify("Could not save the account profile. Check that VS Code extension storage is writable and try again.");
    return;
  }
  try {
    if (key) await host.storeKey(account, key);
    else host.signIn(account);
  } catch {
    // Account metadata was saved; never echo details from credential operations.
    host.notify(auth === "apiKey"
      ? "Account added, but the key could not be saved. Run Claude SDK Copilot: Set API Key to try again."
      : "Account added, but Claude login could not open. Check the CLI installation and run Claude SDK Copilot: Sign In to Subscription.");
  }
}

export function saveManagedAccount(dir: string, account: NamedAccount): void {
  if (accountIdError(account.id, [])) throw new Error("Invalid account ID.");
  // A non-recursive mkdir reserves the ID across extension hosts, including on exFAT.
  const profile = join(dir, `${account.id}.profile`);
  if (existsSync(join(dir, `${account.id}.json`))) {
    throw new Error("An account profile already uses this ID.");
  }
  mkdirSync(profile, { mode: 0o700 });
  try {
    const staged = join(profile, "pending");
    writeFileSync(staged, JSON.stringify(account), { mode: 0o600, flag: "wx" });
    // Rename within the reserved directory publishes the complete record; nothing runs after commit.
    renameSync(staged, join(profile, "record.json"));
  } catch (error) {
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* Preserve the publication error. */ }
    throw error;
  }
}

type ProfileEntry = { name: string; read: () => unknown };

function profileEntries(dir: string, entries: Dirent[]): ProfileEntry[] {
  return entries.flatMap((entry): ProfileEntry[] => {
    // Legacy experimental layout: a record file directly in the profile directory.
    if (entry.isFile() && /^[a-z0-9-]{1,32}\.json$/.test(entry.name)) {
      return [{ name: entry.name.slice(0, -5), read: () => JSON.parse(readFileSync(join(dir, entry.name), "utf8")) }];
    }
    if (entry.isDirectory() && /^[a-z0-9-]{1,32}\.profile$/.test(entry.name)) {
      return [{ name: entry.name.slice(0, -8), read: () => JSON.parse(readFileSync(join(dir, entry.name, "record.json"), "utf8")) }];
    }
    return [];
  });
}

export function readManagedAccounts(dir: string, warn: (message: string) => void = () => {}): unknown[] {
  return profileEntries(dir, readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))).flatMap(({ name, read }) => {
    try {
      const record = read() as { id?: unknown } | undefined;
      if (record?.id === name) return [record];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; // Reserved, not yet published.
    }
    warn("Ignoring an invalid account profile.");
    return [];
  });
}
