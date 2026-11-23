import { expect, mock, test } from "bun:test";
import type * as vscode from "vscode";
import type { buildQueryOptions } from "../src/queryOptions";
import { parseAccounts } from "../src/accounts";
import { LanguageModelToolCallPart, registerVscodeStub } from "./vscode-stub";

registerVscodeStub();
type Handler = (args: object) => Promise<unknown>;
type Options = ReturnType<typeof buildQueryOptions>;
const query = mock((_request: { options: Options }) => (async function* () {})());
mock.module("@anthropic-ai/claude-agent-sdk", () => ({
  tool: (_name: string, _description: string, _shape: unknown, handler: Handler) => handler,
  createSdkMcpServer: (server: unknown) => server,
  query,
}));
const { ClaudeAgentProvider } = await import("../src/provider");
const account = { id: "team", auth: "apiKey", label: "Team" } as const;
const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) };

function setup() {
  query.mockClear();
  const environment = mock(async () => ({ ANTHROPIC_API_KEY: "fake-key" }));
  const provider = new ClaudeAgentProvider("/agent-cwd", { error() {} } as unknown as vscode.LogOutputChannel,
    () => ({ claudePath: "/fake/claude", effort: "" }), () => parseAccounts([account]), environment);
  return { provider, environment };
}

test.each(["rate_limit", "authentication_failed"])("propagates %s without falling back or retrying", async (code) => {
  const { provider, environment } = setup();
  const failure = new Error(code);
  query.mockImplementationOnce(() => { throw failure; });
  const model = (await provider.provideLanguageModelChatInformation()).find(({ id }) => id === "team/claude-sonnet-5-5")!;
  await expect(provider.provideLanguageModelChatResponse(model, [], {}, { report() {} }, token)).rejects.toBe(failure);
  expect(environment.mock.calls).toEqual([[account]]);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query.mock.calls[0][0].options).toMatchObject({ model: "claude-sonnet-5-5", env: { ANTHROPIC_API_KEY: "fake-key" }, cwd: "/agent-cwd" });
});

test("hands the MCP tool call back to Copilot with the original input", async () => {
  const { provider } = setup();
  const input = { file: "example.txt" };
  query.mockImplementationOnce(({ options }) => (async function* () {
    expect(options.allowedTools).toEqual(["mcp__copilot__edit"]);
    const server = options.mcpServers!.copilot as unknown as { tools: Handler[] };
    await server.tools[0](input);
    expect(options.abortController?.signal.aborted).toBe(true);
    throw new Error("simulated SDK abort");
  })());
  const [model] = await provider.provideLanguageModelChatInformation();
  const parts: unknown[] = [];
  await provider.provideLanguageModelChatResponse(model, [], { tools: [{ name: "edit", description: "Edit a file" }] }, { report: (part) => parts.push(part) }, token);
  expect(parts).toHaveLength(1);
  expect(parts[0]).toBeInstanceOf(LanguageModelToolCallPart);
  expect(parts[0]).toMatchObject({ callId: expect.any(String), name: "edit", input });
});

test("picker details distinguish accounts with the same label", async () => {
  const provider = new ClaudeAgentProvider("/agent-cwd", {} as vscode.LogOutputChannel,
    () => ({ claudePath: "/fake/claude", effort: "" }),
    () => parseAccounts([account, { ...account, id: "other" }]), async () => ({}));
  const models = (await provider.provideLanguageModelChatInformation()).filter(({ name }) => name === "Claude Sonnet 5.5 · Team");
  expect(models.map(({ detail }) => detail)).toEqual(["Claude Agent SDK · team", "Claude Agent SDK · other"]);
});
