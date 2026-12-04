// The replay the site shows, in a compact form: arrays aligned with `arms` (and `pools`), numbers rounded.
// scripts/backtest.ts writes it to generated/replay.json; the page and the rule box read it. The agent
// path in the file is computed from the rounded numbers, so re-running it here gives the same answer.
import type { Arm } from "./lp";
import type { Decision, Policy, Tuning } from "./agent";
import type { AgentRow, HourScore, Scored } from "./replay";

export type CompactHour = { t: number; h: number; m: number; s: number[]; e: number[] };
export type CompactRow = { t: number; arm: string; edge: number; cost: number; action: Decision["action"]; reason?: string; p: number[]; b: number[] };

export type ReplayFile = {
  generatedAt: string;
  window: { start: number; end: number; trainFrom: number; split: number };
  pools: { poolId: number; name: string; contractId: string; feePct: number; swaps: number }[];
  arms: Arm[];
  policy: Policy;
  tuning: Tuning;
  costs: { gasPerMoveUsd: number };
  sweep: { settings: number; testMin: number; testMedian: number; testMax: number; train: number };
  hours: CompactHour[];
  next: Scored["next"];
  agent: { rows: CompactRow[]; next: Decision; total: number; moves: number };
  // Test window totals per range, $ per $1,000: edge = fees + rewards + price moves - cost.
  totals: Record<string, { edge: number; fees: number; rewards: number; cost: number; priceMoves: number }>;
  // HBAR/USDC from the split: $1,000 held, or left in one range (set and forget).
  worth: { t: number[]; hold: number[]; fixed: Record<string, number[]> };
};

export const round = (x: number, d = 4) => Math.round(x * 10 ** d) / 10 ** d;

export function compactHour(h: HourScore, arms: Arm[], poolIds: number[]): CompactHour {
  return { t: h.t, h: round(h.hbarUsd, 6), m: round(h.movePct, 3), s: poolIds.map((id) => h.swaps[id] ?? 0), e: arms.map((a) => round(h.edges[a.id])) };
}

export function compactRow(r: AgentRow, arms: Arm[]): CompactRow {
  return {
    t: r.t, arm: r.arm, edge: round(r.edge), cost: round(r.cost), action: r.action, ...(r.reason ? { reason: r.reason } : {}),
    p: ["out", ...arms.map((a) => a.id)].map((id) => round(r.pBest[id] ?? 0, 3)),
    b: arms.map((a) => round(r.belief[a.id] ?? 0)),
  };
}

// Back to what runAgent takes.
export function toScored(f: Pick<ReplayFile, "hours" | "arms" | "pools" | "next">): Scored {
  return {
    arms: f.arms,
    next: f.next,
    hours: f.hours.map((h) => ({
      t: h.t, hbarUsd: h.h, movePct: h.m,
      swaps: Object.fromEntries(f.pools.map((p, i) => [p.poolId, h.s[i]])),
      edges: Object.fromEntries(f.arms.map((a, i) => [a.id, h.e[i]])),
    })),
  };
}
