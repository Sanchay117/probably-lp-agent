// Runs a rule over the stored replay: read the rule (Claude, else the plain parser), then replay the agent
// on Nov 19 to Dec 4 under it. Server-only: it holds the API key and the full replay.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import replayJson from "../generated/replay.json";
import { runAgent, sum } from "./replay";
import { toScored, round, type ReplayFile } from "./data";
import { RuleReading, SYSTEM_PROMPT, parsePlain, toPolicy, describe, type RuleReadingT } from "./rule";
import type { Policy } from "./agent";

const file = replayJson as unknown as ReplayFile;
const scored = toScored(file);

export type RuleResult = {
  policy: Policy;
  understood: string;
  ignored: string[];
  readBy: "claude" | "plain";
  total: number; // $ per $1,000 over holding, Nov 19 to Dec 4
  baseline: number; // the default rule's total, same window
  moves: number;
  hoursByPool: { name: string; hours: number }[]; // where the money sat
  path: { t: number; cum: number }[]; // cumulative edge, every 6 hours
  log: { t: number; action: string; reason: string }[]; // moves and exits, newest first, up to 12
  now: { action: string; to: string; reason: string };
};

async function readWithClaude(rule: string): Promise<RuleReadingT | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ timeout: 20_000, maxRetries: 1 });
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 2000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: SYSTEM_PROMPT,
    output_config: { effort: "low", format: betaZodOutputFormat(RuleReading) },
    messages: [{ role: "user", content: `<rule>\n${rule}\n</rule>` }],
  });
  if (response.stop_reason === "refusal") return null;
  return response.parsed_output ?? null;
}

export async function tryRule(ruleText: string): Promise<RuleResult> {
  let reading: RuleReadingT | null = null;
  let readBy: RuleResult["readBy"] = "plain";
  try {
    reading = await readWithClaude(ruleText);
    if (reading) readBy = "claude";
  } catch (err) {
    console.error("rule: Claude read failed, using the plain parser:", err instanceof Error ? err.message : err);
  }
  reading ??= parsePlain(ruleText);
  const policy = toPolicy(reading, ruleText);
  return replayPolicy(policy, {
    understood: readBy === "claude" && reading.understood ? reading.understood : describe(policy),
    ignored: reading.ignored.slice(0, 4),
    readBy,
  });
}

// The replay half on its own, for a rule already read (scripts/examples.ts --keep-readings re-runs stored
// readings after an engine change without asking Claude again).
export function replayPolicy(policy: Policy, read: Pick<RuleResult, "understood" | "ignored" | "readBy">): RuleResult {
  const run = runAgent(scored, { policy, costs: file.costs, tuning: file.tuning, evalFrom: file.window.split });

  const label = (id: string) => (id === "out" ? "Sitting out" : file.arms.find((a) => a.id === id)?.label ?? id);
  const byPool = new Map<string, number>();
  for (const r of run.rows) {
    const name = r.arm === "out" ? "Sitting out" : file.pools.find((p) => r.arm.startsWith(`${p.poolId}:`))!.name;
    byPool.set(name, (byPool.get(name) ?? 0) + 1);
  }
  let cum = 0;
  const path: RuleResult["path"] = [];
  run.rows.forEach((r, i) => {
    cum += r.edge;
    if (i % 6 === 5 || i === run.rows.length - 1) path.push({ t: r.t + 3600, cum: round(cum, 2) });
  });
  return {
    policy,
    ...read,
    total: round(sum(run.rows, (r) => r.edge), 2),
    baseline: file.agent.total,
    moves: run.state.moves.length,
    hoursByPool: [...byPool].map(([name, hours]) => ({ name, hours })).sort((a, b) => b.hours - a.hours),
    path,
    log: run.rows.filter((r) => r.action !== "stay").slice(-12).reverse().map((r) => ({ t: r.t, action: r.action, reason: r.reason ?? label(r.arm) })),
    now: { action: run.next.action, to: label(run.next.to), reason: run.next.reason },
  };
}
