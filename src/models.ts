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

// Copilot's picker cannot nest a selector, so effort is offered as extra entries.
export const EFFORTS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
] as const;

export function listAccountModels(accounts: readonly Account[]) {
  return accounts.flatMap((account) => MODELS.flatMap((model) => {
    const baseName = model.name.replace(" (Agent SDK)", "");
    const name = account.auth === "inherited" ? model.name : `${baseName} · ${account.label}`;
    const id = account.auth === "inherited" ? model.id : `${account.id}/${model.id}`;
    return [
      { ...model, id, name },
      ...EFFORTS.map((effort) => ({
        ...model,
        id: `${id}/${effort.value}`,
        name: `${baseName} · ${effort.label}${account.auth === "inherited" ? "" : ` · ${account.label}`}`,
        tooltip: `${model.tooltip} Reasoning effort: ${effort.label.toLowerCase()}.`,
      })),
    ];
  }));
}

export function resolveAccountModel(id: string, accounts: readonly Account[]) {
  const parts = id.split("/");
  const effort = EFFORTS.find((candidate) => candidate.value === parts.at(-1))?.value;
  const names = effort && parts.length > 1 ? parts.slice(0, -1) : parts;
  const account = names.length === 1
    ? accounts.find((candidate) => candidate.auth === "inherited")
    : accounts.find((candidate) => candidate.auth !== "inherited" && candidate.id === names[0]);
  const model = names.length <= 2 ? MODELS.find((candidate) => candidate.id === names.at(-1)) : undefined;
  if (!account || !model) throw new Error("Claude account or model is unavailable. Select a model again in the Copilot picker.");
  return { account, modelId: model.id, effort };
}
