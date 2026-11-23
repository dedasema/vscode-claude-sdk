import type { Options, McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk" with { "resolution-mode": "import" };

interface QuerySettings {
  model: string;
  claudePath: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  effort: string;
  abortController: AbortController;
  toolNames: readonly string[];
  server?: McpSdkServerConfigWithInstance;
  requireTool: boolean;
}

export function buildQueryOptions(settings: QuerySettings): Options {
  const allowedTools = settings.toolNames.map((name) => `mcp__copilot__${name}`);
  const allowlist = new Set(allowedTools);
  return {
    model: settings.model,
    pathToClaudeCodeExecutable: settings.claudePath,
    cwd: settings.cwd,
    strictMcpConfig: true,
    tools: [],
    settingSources: [],
    allowedTools,
    permissionMode: "default",
    canUseTool: async (name, input, { mcpServer }) =>
      allowlist.has(name) && (!mcpServer || (mcpServer.name === "copilot" && mcpServer.source === "sdk"))
        ? { behavior: "allow", updatedInput: input }
        : { behavior: "deny", message: "Only the current Copilot tools are permitted." },
    ...(settings.effort ? { effort: settings.effort as NonNullable<Options["effort"]> } : {}),
    ...(settings.requireTool ? { systemPrompt: "You must call one of the provided tools before answering." } : {}),
    ...(settings.server ? { mcpServers: { copilot: settings.server } } : {}),
    maxTurns: settings.server ? 2 : 1,
    includePartialMessages: true,
    abortController: settings.abortController,
    env: settings.env,
  };
}
