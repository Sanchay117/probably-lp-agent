// What the page shows about the Uniswap run, derived from generated/uniswap.json (scripts/uniswap.ts).
import uniJson from "../generated/uniswap.json";
import type { Arm } from "./lp";
import type { Decision } from "./agent";
import type { Series } from "./view";

export type UniFile = {
  generatedAt: string;
  window: { start: number; end: number; split: number };
  pools: { poolId: number; name: string; address: string; feePct: number; lpShare: number; swaps: number; testSwaps: number }[];
  arms: Arm[];
  policy: { rule: string };
  tuning: { confidence: number };
  gas: { gasPerMove: number; gwei: number; ethUsd: number; usd: number; note: string; steps: { close: number; swap: number; mint: number } };
  agent: {
    total: number;
    moves: number;
    held: Record<string, number>;
    outSpans: [number, number][];
    peak: { t: number; arm: string; p: number }; // its surest hour: how sure it got that one range was best
    leaned: Record<string, number>; // hours each range was its top pick
    next: Decision;
    path: number[];
    acts: { t: number; action: string; to: string; reason?: string }[];
  };
  t: number[];
  eth: number[];
  paths: Record<string, number[]>;
  totals: Record<string, { edge: number; fees: number; rewards: number; cost: number; priceMoves: number }>;
  worth: { hold: number[]; fixed: Record<string, number[]> };
};

export const uni = uniJson as unknown as UniFile;
export const uniLabel = (id: string) => (id === "out" ? "Sit out" : uni.arms.find((a) => a.id === id)?.label ?? id);

// Ranges by what they made over holding, best first.
export const uniRanked = () =>
  Object.entries(uni.totals)
    .map(([id, v]) => ({ id, label: uniLabel(id), ...v }))
    .sort((a, b) => b.edge - a.edge);

// Running totals, $ per $1,000 over holding: the agent, the best range in hindsight and the worst.
export function uniChart(): { t: number[]; series: Series[]; outSpans: [number, number][] } {
  const ranked = uniRanked();
  const best = ranked[0], worst = ranked[ranked.length - 1];
  // When it sat out every hour, shading the whole chart says nothing; the note says it instead.
  const outSpans = uni.agent.moves === 0 ? [] : uni.agent.outSpans;
  return {
    t: [uni.window.split, ...uni.t.map((t) => t + 3600)],
    series: [
      { id: "agent", label: "Probably", color: "#00897B", values: [0, ...uni.agent.path], hero: true },
      { id: best.id, label: best.label, color: "#5146E0", values: [0, ...uni.paths[best.id]] },
      { id: worst.id, label: worst.label, color: "#D9480F", values: [0, ...uni.paths[worst.id]] },
    ],
    outSpans,
  };
}

export function uniFacts() {
  const ranked = uniRanked();
  const behind = new Set(ranked.filter((r) => r.edge < 0).map((r) => r.id));
  const held = Object.entries(uni.agent.held).sort((a, b) => b[1] - a[1]);
  const hours = Object.values(uni.agent.held).reduce((a, b) => a + b, 0);
  const last = (xs: number[]) => xs[xs.length - 1];
  return {
    total: uni.agent.total,
    moves: uni.agent.moves,
    hours,
    places: held.map(([id, h]) => ({ id, label: uniLabel(id), hours: h })),
    out: uni.agent.held.out ?? 0,
    swaps: uni.pools.reduce((a, p) => a + p.swaps, 0),
    hold: last(uni.worth.hold),
    fixed: Object.fromEntries(Object.entries(uni.worth.fixed).map(([k, v]) => [k, last(v)])),
    ethStart: uni.eth[0],
    ethEnd: last(uni.eth),
    lost: behind.size,
    ranges: ranked.length,
    best: ranked[0],
    worst: ranked[ranked.length - 1],
    peak: uni.agent.peak,
    // Hours its top pick was a range that ended behind holding: what being sure before moving saved it from.
    leanedBehind: Object.entries(uni.agent.leaned).reduce((a, [id, h]) => a + (behind.has(id) ? h : 0), 0),
  };
}
