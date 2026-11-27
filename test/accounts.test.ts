import { expect, mock, test } from "bun:test";
import * as path from "node:path";
import { accountEnvironment, accountSecretKey, parseAccounts } from "../src/accounts";
import { listAccountModels, resolveAccountModel } from "../src/models";

const api = { id: "work", label: "Work", auth: "apiKey" } as const;
const subscription = { id: "personal", label: "Personal", auth: "subscription" } as const;
const inherited = { PATH: "/fake", anthropic_api_key: "inherited", ANTHROPIC_AUTH_TOKEN: "inherited", Claude_Code_OAuth_Token: "inherited", Claude_Config_Dir: "/inherited" };

test("validates entries, logs invalid indexes without values, and adds implicit default", () => {
  const warn = mock(() => {});
  const bad = [null, { ...api, id: "default" }, { ...api, id: "../x" }, { ...api, id: "a\n" }, { ...api, id: "A" }, { ...api, id: "x".repeat(33) }, { ...api, label: " " }, { ...api, auth: "oauth" }, { ...api, id: "extra", apiKey: "must-not-log" }, api];
  expect(parseAccounts([api, subscription, ...bad], warn)).toEqual([{ id: "default", auth: "inherited", label: "Default" }, api, subscription]);
  expect(warn).toHaveBeenCalledTimes(bad.length);
  expect(warn.mock.calls.flat().join(" ")).not.toContain("../x");
  expect(warn.mock.calls.flat().join(" ")).not.toContain("must-not-log");
});

test("preserves bare ids, labels named models and never resolves an unknown account to default", () => {
  const accounts = parseAccounts([api, subscription]);
  const items = listAccountModels(accounts);
  expect(items).toHaveLength(36); // 3 accounts × 3 models × (default + 3 efforts)
  expect(items.map((item) => item.id)).toContain("claude-sonnet-5-5");
  expect(items.find((item) => item.id === "work/claude-sonnet-5-5")?.name).toBe("Claude Sonnet 5.5 · Work");
  expect(resolveAccountModel("work/claude-sonnet-5-5", accounts)).toEqual({ account: api, modelId: "claude-sonnet-5-5" });
  expect(resolveAccountModel("claude-sonnet-5-5", accounts).account.id).toBe("default");
  for (const id of ["deleted/claude-sonnet-5-5", "default/claude-sonnet-5-5", "work/other"]) {
    expect(() => resolveAccountModel(id, accounts)).toThrow();
  }
});

test("default inherits env without looking up a key", async () => {
  const get = mock(async () => "key");
  expect(await accountEnvironment(parseAccounts([])[0], inherited, "/storage", get)).toEqual(inherited);
  expect(get).not.toHaveBeenCalled();
});

test("API key uses only the selected secret and fails without it", async () => {
  const get = mock(async () => "selected-key");
  expect(await accountEnvironment(api, inherited, "/storage", get)).toEqual({ PATH: "/fake", CLAUDE_CONFIG_DIR: path.join("/storage", "accounts", "work"), ANTHROPIC_API_KEY: "selected-key" });
  expect(get).toHaveBeenCalledWith(accountSecretKey(api.id));
  await expect(accountEnvironment(api, inherited, "/storage", async () => undefined)).rejects.toThrow("claudeSdkCopilot.setApiKey");
  expect(inherited.anthropic_api_key).toBe("inherited");
});

test("subscription strips inherited auth case-insensitively and never looks up any key", async () => {
  const get = mock(async () => "key");
  expect(await accountEnvironment(subscription, inherited, "/storage", get)).toEqual({ PATH: "/fake", CLAUDE_CONFIG_DIR: path.join("/storage", "accounts", "personal") });
  expect(get).not.toHaveBeenCalled();
});
test("effort variants are visible picker entries and resolve with their effort", () => {
  const accounts = parseAccounts([api]);
  const items = listAccountModels(accounts);
  const ids = items.map((item) => item.id);
  for (const id of ["claude-sonnet-5-5", "claude-sonnet-5-5/high", "work/claude-sonnet-5-5", "work/claude-sonnet-5-5/low"]) expect(ids).toContain(id);
  expect(items.find((item) => item.id === "claude-sonnet-5-5/high")?.name).toBe("Claude Sonnet 5.5 · High");
  expect(items.find((item) => item.id === "work/claude-sonnet-5-5/high")?.name).toBe("Claude Sonnet 5.5 · High · Work");
  expect(resolveAccountModel("claude-sonnet-5-5/high", accounts)).toEqual({ account: accounts[0], modelId: "claude-sonnet-5-5", effort: "high" });
  expect(resolveAccountModel("work/claude-sonnet-5-5/low", accounts)).toEqual({ account: api, modelId: "claude-sonnet-5-5", effort: "low" });
  expect(resolveAccountModel("claude-sonnet-5-5", accounts).effort).toBeUndefined();
  expect(() => resolveAccountModel("claude-sonnet-5-5/turbo", accounts)).toThrow();
  expect(() => resolveAccountModel("default/claude-sonnet-5-5/high", accounts)).toThrow();
});
