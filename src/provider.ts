import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import type { SDKUserMessage } from "@anthropic-ai/claude-agent-sdk" with { "resolution-mode": "import" };
import { LIMITS, listAccountModels, resolveAccountModel } from "./models";
import type { Account } from "./accounts";
import { toTurn } from "./convert";
import { toShape } from "./schema";
import { buildQueryOptions } from "./queryOptions";
import { estimateTokens, renderTranscript, type Turn } from "./transcript";

export interface ProviderSettings {
  claudePath: string;
  effort: string; // "" = model default
}

interface PendingToolCall {
  callId: string;
  name: string;
  input: unknown;
}

type Sdk = typeof import("@anthropic-ai/claude-agent-sdk", { with: { "resolution-mode": "import" } });

export class ClaudeAgentProvider implements vscode.LanguageModelChatProvider {
  private readonly changed = new vscode.EventEmitter<void>();
  // Fired to make Copilot call provideLanguageModelChatInformation again.
  readonly onDidChangeLanguageModelChatInformation = this.changed.event;

  constructor(
    private readonly workDir: string,
    private readonly log: vscode.LogOutputChannel,
    private readonly settings: () => ProviderSettings,
    private readonly accounts: () => readonly Account[],
    private readonly environment: (account: Account) => Promise<NodeJS.ProcessEnv>,
  ) {}

  refreshModels(): void {
    this.changed.fire();
  }

  dispose(): void {
    this.changed.dispose();
  }

  async provideLanguageModelChatInformation(): Promise<vscode.LanguageModelChatInformation[]> {
    return listAccountModels(this.accounts()).map((m) => ({
      id: m.id,
      name: m.name,
      family: "claude",
      version: "5.5",
      tooltip: m.tooltip,
      detail: m.id.includes("/") ? `Claude Agent SDK · ${m.id.split("/")[0]}` : "Claude Agent SDK",
      maxInputTokens: LIMITS.maxInputTokens,
      maxOutputTokens: LIMITS.maxOutputTokens,
      capabilities: { toolCalling: true, imageInput: true },
    }));
  }

  async provideLanguageModelChatResponse(
    model: vscode.LanguageModelChatInformation,
    messages: readonly vscode.LanguageModelChatRequestMessage[],
    options: vscode.ProvideLanguageModelChatResponseOptions,
    progress: vscode.Progress<vscode.LanguageModelResponsePart>,
    token: vscode.CancellationToken,
  ): Promise<void> {
    const { account, modelId, effort } = resolveAccountModel(model.id, this.accounts());
    const env = await this.environment(account);
    const settings = this.settings();
    const prompt = buildPrompt(messages.map(toTurn));

    // ESM-only SDK: lazy import keeps extension activation cheap and works from CommonJS output.
    const sdk: Sdk = await import("@anthropic-ai/claude-agent-sdk");

    // Copilot tools become in-process MCP tools. Calling one ends the turn; Copilot runs it and sends the result back.
    const pending: PendingToolCall[] = [];
    const abortController = new AbortController();
    const copilotTools = options.tools ?? [];
    const sdkTools = toSdkTools(sdk, copilotTools, (call) => {
      pending.push(call);
      abortController.abort();
    });
    const requireTool = options.toolMode === vscode.LanguageModelChatToolMode.Required;

    const cancel = token.onCancellationRequested(() => abortController.abort());
    try {
      for await (const msg of sdk.query({
        prompt,
        options: buildQueryOptions({
          model: modelId,
          claudePath: settings.claudePath,
          cwd: this.workDir,
          effort: effort ?? settings.effort,
          requireTool,
          toolNames: copilotTools.map((t) => t.name),
          server: sdkTools.length ? sdk.createSdkMcpServer({ name: "copilot", tools: sdkTools }) : undefined,
          abortController,
          env,
        }),
      })) {
        if (msg.type === "stream_event" && msg.event.type === "content_block_delta" && msg.event.delta.type === "text_delta") {
          progress.report(new vscode.LanguageModelTextPart(msg.event.delta.text));
        } else if (msg.type === "result" && (msg.subtype !== "success" || msg.is_error)) {
          throw new Error(`Claude Agent SDK turn failed: ${msg.subtype}`);
        }
      }
    } catch (err) {
      // Our own abort after a tool call is the normal end of that turn.
      const delegated = pending.length > 0 && abortController.signal.aborted;
      if (!delegated) {
        if (!token.isCancellationRequested) {
          this.log.error("Request failed", err instanceof Error ? err.name : "unknown");
        }
        throw err;
      }
    } finally {
      cancel.dispose();
    }

    for (const call of pending) {
      progress.report(new vscode.LanguageModelToolCallPart(call.callId, call.name, call.input as object));
    }
  }

  async provideTokenCount(
    _model: vscode.LanguageModelChatInformation,
    text: string | vscode.LanguageModelChatRequestMessage,
  ): Promise<number> {
    if (typeof text === "string") {
      return estimateTokens(text);
    }
    return estimateTokens(renderTranscript([toTurn(text)]).text);
  }
}

// Images go in a single streaming user message; plain text stays a string prompt.
export function buildPrompt(turns: readonly Turn[]): string | AsyncIterable<SDKUserMessage> {
  const { text, images } = renderTranscript(turns);
  if (images.length === 0) return text;
  return (async function* () {
    yield {
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "text", text },
          ...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })),
        ],
      },
      parent_tool_use_id: null,
    } as SDKUserMessage;
  })();
}

function toSdkTools(
  sdk: Sdk,
  copilotTools: readonly vscode.LanguageModelChatTool[],
  onCall: (call: PendingToolCall) => void,
) {
  return copilotTools.map((t) =>
    sdk.tool(
      t.name,
      t.description,
      toShape((t.inputSchema ?? { type: "object", properties: {} }) as Parameters<typeof toShape>[0]),
      async (args) => {
        onCall({ callId: randomUUID(), name: t.name, input: args });
        return { content: [{ type: "text", text: "Delegated to host." }] };
      },
    ),
  );
}
