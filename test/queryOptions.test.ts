import { expect, test } from "bun:test";
import { buildQueryOptions } from "../src/queryOptions";

const abortController = new AbortController();
const server = { type: "sdk" as const, name: "copilot", instance: {} as never };
const base = { model: "claude-sonnet-5-5", claudePath: "/fake/claude", cwd: "/agent-cwd", env: { PATH: "/fake" }, abortController, effort: "high" };

test("isolates every SDK query even when no tools were supplied", async () => {
  const options = buildQueryOptions({ ...base, toolNames: [], requireTool: false });
  expect(options).toMatchObject({ strictMcpConfig: true, tools: [], settingSources: [], allowedTools: [], cwd: base.cwd, permissionMode: "default", maxTurns: 1, model: base.model, effort: "high", env: base.env, includePartialMessages: true });
  expect(options.mcpServers).toBeUndefined();
  expect((await options.canUseTool!("Read", {}, { signal: abortController.signal })).behavior).toBe("deny");
});

test("only allows the current delegated Copilot tools", async () => {
  const options = buildQueryOptions({ ...base, toolNames: ["edit"], server, requireTool: true });
  expect(options.allowedTools).toEqual(["mcp__copilot__edit"]);
  expect(options.mcpServers).toEqual({ copilot: server });
  expect(options.maxTurns).toBe(2);
  expect(options.systemPrompt).toContain("must call");
  const call = { signal: abortController.signal };
  for (const name of ["Bash", "edit", "mcp__other__edit", "mcp__copilot__read"]) {
    expect((await options.canUseTool!(name, {}, call)).behavior).toBe("deny");
  }
  expect((await options.canUseTool!("mcp__copilot__edit", {}, { ...call, mcpServer: { name: "copilot", source: "project" } })).behavior).toBe("deny");
  expect(await options.canUseTool!("mcp__copilot__edit", { file: "x" }, call)).toEqual({ behavior: "allow", updatedInput: { file: "x" } });
});
