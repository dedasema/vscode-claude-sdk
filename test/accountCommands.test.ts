import { expect, mock, test } from "bun:test";
import * as path from "node:path";
import { accountSecretKey, type NamedAccount } from "../src/accounts";
import { createAccountCommands } from "../src/accountCommands";

const api = { id: "work", label: "Work", auth: "apiKey" } as const;
const subscription = { id: "personal", label: "Personal", auth: "subscription" } as const;

function setup(selection?: NamedAccount, password?: string) {
  const pick = mock(async (_choices: readonly NamedAccount[]) => selection);
  const promptForKey = mock(async () => password);
  const store = mock(async (_key: string, _value: string) => {});
  const remove = mock(async (_key: string) => {});
  const openTerminal = mock((_options: any) => {});
  const makeDirectory = mock((_directory: string) => {});
  const commands = createAccountCommands({
    accounts: () => [api, subscription], pick, promptForKey, store, remove,
    openTerminal, makeDirectory, storage: "/storage", cwd: "/agent-cwd",
    executable: () => "/fake/claude", inherited: () => ({ PATH: "/fake", anthropic_auth_token: "inherited" }),
    notify: mock(() => {}),
  });
  return { commands, pick, promptForKey, store, remove, openTerminal, makeDirectory };
}

test("set and clear affect only the selected API key in SecretStorage", async () => {
  const t = setup(api, " fake-key ");
  await t.commands.setApiKey();
  await t.commands.clearApiKey();
  expect(t.pick.mock.calls).toEqual([[[api]], [[api]]]);
  expect(t.store).toHaveBeenCalledWith(accountSecretKey("work"), "fake-key");
  expect(t.remove).toHaveBeenCalledWith(accountSecretKey("work"));
  expect(t.openTerminal).not.toHaveBeenCalled();
});

test("cancelling key input or account selection makes no changes", async () => {
  const input = setup(api);
  await input.commands.setApiKey();
  expect(input.store).not.toHaveBeenCalled();
  const select = setup();
  await select.commands.clearApiKey();
  await select.commands.signIn();
  expect(select.remove).not.toHaveBeenCalled();
  expect(select.makeDirectory).not.toHaveBeenCalled();
  expect(select.openTerminal).not.toHaveBeenCalled();
});

test("subscription opens Claude directly with auth login and only that account environment", async () => {
  const t = setup(subscription);
  await t.commands.signIn();
  const dir = path.join("/storage", "accounts", "personal");
  expect(t.pick).toHaveBeenCalledWith([subscription]);
  expect(t.makeDirectory).toHaveBeenCalledWith(dir);
  expect(t.openTerminal).toHaveBeenCalledWith({ name: "Claude Login: Personal", shellPath: "/fake/claude", shellArgs: ["auth", "login"], cwd: "/agent-cwd", strictEnv: true, env: { PATH: "/fake", CLAUDE_CONFIG_DIR: dir } });
  expect(t.store).not.toHaveBeenCalled();
});
