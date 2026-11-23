import type { Account } from "./accounts";

// Pinned IDs. Verified with `claude --model <id>`. claude-fable-5-1 is left out: it needs usage credits.
export const MODELS = [
  {
    id: "claude-opus-5-5",
    name: "Claude Opus 5.5 (Agent SDK)",
    tooltip: "Long-running agentic coding and knowledge work. Default effort: medium.",
  },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5 (Agent SDK)",
    tooltip: "Best balance of speed and intelligence. Default effort: high.",
  },
  {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5 (Agent SDK)",
    tooltip: "Fastest; high-volume, latency-sensitive tasks. Default effort: medium.",
  },
] as const;

// Official limits for all current models (platform.claude.com models overview).
export const LIMITS = { maxInputTokens: 1_000_000, maxOutputTokens: 128_000 } as const;

export function listAccountModels(accounts: readonly Account[]) {
  return accounts.flatMap((account) => MODELS.map((model) => account.auth === "inherited" ? model : {
    ...model,
    id: `${account.id}/${model.id}`,
    name: `${model.name.replace(" (Agent SDK)", "")} · ${account.label}`,
  }));
}

export function resolveAccountModel(id: string, accounts: readonly Account[]) {
  const parts = id.split("/");
  const account = parts.length === 1
    ? accounts.find((candidate) => candidate.auth === "inherited")
    : accounts.find((candidate) => candidate.auth !== "inherited" && candidate.id === parts[0]);
  const model = parts.length <= 2 ? MODELS.find((candidate) => candidate.id === parts.at(-1)) : undefined;
  if (!account || !model) throw new Error("Claude account or model is unavailable. Select a model again in the Copilot picker.");
  return { account, modelId: model.id };
}
