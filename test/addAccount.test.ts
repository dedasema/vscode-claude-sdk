import { expect, mock, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addAccount, generateAccountId, readManagedAccounts, saveManagedAccount } from "../src/addAccount";
import type { NamedAccount } from "../src/accounts";

test("generates a valid storage ID without asking for one", () => {
  expect(generateAccountId("a0ea46ed-2b91-443d-9eaf-2a461abe67ff")).toBe("a0ea46ed2b91443d9eaf2a461abe67ff");
});

function setup(auth: NamedAccount["auth"] = "apiKey", key?: string, entries: unknown[] = []) {
  const write = mock(async (_value: NamedAccount) => {});
  const storeKey = mock(async (_account: NamedAccount, _value: string) => {});
  const signIn = mock((_account: NamedAccount) => {});
  const promptForKey = mock(async () => key);
  const notify = mock((_message: string) => {});
  const host = { read: () => entries, write, storeKey, signIn, promptForKey, notify,
    label: async () => " Personal ", id: () => "personal", auth: async () => auth };
  return { host, write, storeKey, signIn, promptForKey, notify };
}

test("adds an API key account without putting the key in settings or replacing existing entries", async () => {
  const existing = { id: "work", label: "Work", auth: "subscription" };
  const t = setup("apiKey", " fake-key ", [existing]);
  const account = { id: "personal", label: "Personal", auth: "apiKey" };
  await addAccount(t.host);
  expect(t.write.mock.calls).toEqual([[account]]);
  expect(t.storeKey.mock.calls).toEqual([[account, "fake-key"]]);
  expect(t.signIn).not.toHaveBeenCalled();
});

test("subscription is explicit; invokes official login adapter without asking for a key", async () => {
  const t = setup("subscription");
  const account = { id: "personal", label: "Personal", auth: "subscription" };
  await addAccount(t.host);
  expect(t.write.mock.calls).toEqual([[account]]);
  expect(t.signIn.mock.calls).toEqual([[account]]);
  expect(t.promptForKey).not.toHaveBeenCalled();
  expect(t.storeKey).not.toHaveBeenCalled();
});

test("cancelling key entry leaves settings and credentials unchanged", async () => {
  const t = setup();
  await addAccount(t.host);
  expect(t.write).not.toHaveBeenCalled();
  expect(t.storeKey).not.toHaveBeenCalled();
  expect(t.signIn).not.toHaveBeenCalled();
});

test("rejects a duplicate or invalid ID without touching settings or credentials", async () => {
  for (const id of ["personal", "default", "../outside"]) {
    const t = setup("apiKey", "fake-key", [{ id: "personal" }]);
    await addAccount({ ...t.host, id: () => id });
    expect(t.notify).toHaveBeenCalledTimes(1);
    expect(t.write).not.toHaveBeenCalled();
    expect(t.promptForKey).not.toHaveBeenCalled();
    expect(t.storeKey).not.toHaveBeenCalled();
    expect(t.signIn).not.toHaveBeenCalled();
  }
});

test("a failed profile write never touches credentials or exposes the storage error", async () => {
  for (const auth of ["apiKey", "subscription"] as const) {
    const t = setup(auth, "fake-key");
    await addAccount({ ...t.host, write: async () => { throw new Error("private path"); } });
    expect(t.notify.mock.calls).toEqual([["Could not save the account profile. Check that VS Code extension storage is writable and try again."]]);
    expect(t.storeKey).not.toHaveBeenCalled();
    expect(t.signIn).not.toHaveBeenCalled();
  }
});

test("two windows can save different accounts from the same snapshot without overwriting", async () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-managed-"));
  const work = { id: "work", label: "Work", auth: "apiKey" } as const;
  const personal = { id: "personal", label: "Personal", auth: "subscription" } as const;
  try {
    const legacy = { id: "legacy", label: "Legacy", auth: "subscription" } as const;
    writeFileSync(join(dir, "legacy.json"), JSON.stringify(legacy));
    mkdirSync(join(dir, "reserved.profile"));
    expect(() => saveManagedAccount(dir, { ...work, id: "reserved" })).toThrow();
    expect(readManagedAccounts(dir)).toEqual([legacy]);
    const snapshotA = readManagedAccounts(dir);
    const snapshotB = readManagedAccounts(dir);
    expect(snapshotA).toEqual(snapshotB);
    const a = setup("apiKey", "fake", snapshotA);
    const b = setup("subscription", undefined, snapshotB);
    await Promise.all([
      addAccount({ ...a.host, label: async () => "Work", id: () => "work", write: async (account) => saveManagedAccount(dir, account) }),
      addAccount({ ...b.host, write: async (account) => saveManagedAccount(dir, account) }),
    ]);
    expect(readManagedAccounts(dir)).toEqual([legacy, personal, work]);
    expect(() => saveManagedAccount(dir, { ...work, label: "Overwrite" })).toThrow();
    expect(readManagedAccounts(dir)).toEqual([legacy, personal, work]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
