// Hour-by-hour replay of real swaps across pools, in two halves.
// scoreHours: what every pool and range earned each hour versus holding the same tokens. Needs no rule.
// runAgent: the agent's beliefs and decisions over those scores, under a rule, using only what it could
// have known at the top of each hour. The backtest, the sweep, the rule box and the live agent share both.
import { WIDTHS, OUT, RangeStrategy, type Arm, type Costs } from "./lp";
import { emptyBelief, update, type Belief } from "./beliefs";
import { decide, moveCostPer1k, DEFAULT_TUNING, type AgentState, type Policy, type Tuning, type Decision } from "./agent";
import { usdPerHbar, usdPerRaw0, usdPerSauce, lariUsdPerHour, POOLS, type PoolConfig } from "./pool";
import type { Swap } from "./mirror";

export type PoolSeries = { pool: PoolConfig; swaps: Swap[] };

export function buildArms(pools: PoolConfig[]): Arm[] {
  return pools.flatMap((p) => WIDTHS.map((w) => ({ id: `${p.poolId}:${w.id}`, label: `${p.name} ${w.label}`, poolId: p.poolId, halfWidth: w.halfWidth })));
}

// Ranges are scored with $1,000 each, so every edge reads as "$ per $1,000".
export const SCORE_CAPITAL_USD = 1000;
const FALLBACK_SAUCE_USD = 0.00741782705201673; // SaucerSwap /tokens API, 2026-12-04, if the SAUCE pool isn't loaded

export type HourScore = {
  t: number; // top of the hour, unix seconds
  hbarUsd: number; // $ per HBAR at the top of the hour
  movePct: number; // HBAR's move over the previous hour, % (known at the top of this hour)
  swaps: Record<number, number>; // swaps per pool this hour
  edges: Record<string, number>; // each range's edge this hour, $ per $1,000 versus holding the same tokens
  // Where each edge came from: swap fees, LARI rewards, cost of re-centring (the rest is price moves).
  parts?: Record<string, { fees: number; rewards: number; cost: number }>;
  // HBAR/USDC only, from worthFrom: what $1,000 (half USDC, half HBAR) is worth if held, or left in one range.
  worth?: { hold: number; fixed: Record<string, number> };
};

export type Scored = {
  hours: HourScore[];
  arms: Arm[];
  // After the last hour: the price and HBAR's move in that hour, for deciding the next one.
  next: { t: number; hbarUsd: number; movePct: number };
};

export function scoreHours(series: PoolSeries[], start: number, end: number, opts: { costs: Costs; worthFrom?: number }): Scored {
  const pools = series.map((s) => s.pool);
  if (!series.find((s) => s.pool.poolId === 9)) throw new Error("the HBAR/USDC pool (9) is needed to price HBAR");
  const arms = buildArms(pools);

  const hourStarts: number[] = [];
  for (let t = start; t < end; t += 3600) hourStarts.push(t);
  const byHour = new Map<number, Map<number, Swap[]>>();
  for (const h of hourStarts) byHour.set(h, new Map(pools.map((p) => [p.poolId, []])));
  for (const s of series) for (const sw of s.swaps) {
    if (sw.t < start || sw.t >= end) continue;
    const h = Math.floor((sw.t - start) / 3600) * 3600 + start;
    byHour.get(h)!.get(s.pool.poolId)!.push(sw);
  }

  const strategies = new Map(arms.map((a) => [a.id, new RangeStrategy(a.halfWidth, SCORE_CAPITAL_USD)]));
  // HBAR/USDC set-and-forget ranges and plain holding, in dollars: what most LPs actually do.
  const fixed = new Map(WIDTHS.map((w) => [w.id, new RangeStrategy(w.halfWidth, 1000, { fixed: true })]));
  let hold0 = 0, hold1 = 0;

  // Each pool's price and active liquidity: the last swap before the window, else its first swap.
  const tip: Record<number, { s: number; L: number }> = {};
  for (const s of series) {
    const before = s.swaps.filter((w) => w.t < start).at(-1);
    const first = before ?? s.swaps.find((w) => w.t >= start);
    tip[s.pool.poolId] = { s: first?.sp ?? 1, L: first?.L ?? 0 };
  }
  const hbarNow = () => usdPerHbar(tip[9].s ** 2);
  const sauceNow = (hbarUsd: number) => (tip[2] ? usdPerSauce(tip[2].s, hbarUsd) : FALLBACK_SAUCE_USD);
  let prevHbarUsd = hbarNow();
  const worthFrom = opts.worthFrom ?? Infinity;
  const hours: HourScore[] = [];

  for (const h of hourStarts) {
    const hourSwaps = byHour.get(h)!;
    const hbarUsd = hbarNow();
    const sauceUsd = sauceNow(hbarUsd);
    const edges: Record<string, number> = {};
    const parts: Record<string, { fees: number; rewards: number; cost: number }> = {};
    for (const a of arms) {
      const p = POOLS[a.poolId!];
      const t = tip[p.poolId];
      const r = strategies.get(a.id)!.step(t.s, hourSwaps.get(p.poolId)!, p, opts.costs, usdPerRaw0(t.s, hbarUsd), {
        t0: h, lActive: t.L, lariUsdPerHour: lariUsdPerHour(p, h, hbarUsd, sauceUsd),
      });
      edges[a.id] = r.edgeUsdPer1k;
      parts[a.id] = { fees: r.feesUsdPer1k, rewards: r.rewardsUsdPer1k, cost: r.costUsdPer1k };
    }

    const tracking = h >= worthFrom;
    if (tracking) {
      if (hold0 === 0) {
        hold0 = 500e6;
        hold1 = 500e6 * tip[9].s ** 2;
      }
      const lari9 = lariUsdPerHour(POOLS[9], h, hbarUsd, sauceUsd);
      for (const [, f] of fixed) f.step(tip[9].s, hourSwaps.get(9)!, POOLS[9], opts.costs, 1e-6, { t0: h, lActive: tip[9].L, lariUsdPerHour: lari9 });
    }

    // Advance each pool's price and active liquidity to the end of the hour.
    for (const p of pools) {
      const sw = hourSwaps.get(p.poolId)!;
      if (sw.length) tip[p.poolId] = { s: sw[sw.length - 1].sp, L: sw[sw.length - 1].L };
    }
    const s9 = tip[9].s;
    hours.push({
      t: h,
      hbarUsd,
      movePct: (hbarUsd / prevHbarUsd - 1) * 100,
      swaps: Object.fromEntries(pools.map((p) => [p.poolId, hourSwaps.get(p.poolId)!.length])),
      edges,
      parts,
      worth: tracking ? { hold: (hold0 + hold1 / s9 ** 2) / 1e6, fixed: Object.fromEntries([...fixed].map(([id, f]) => [id, f.total(s9) / 1e6])) } : undefined,
    });
    prevHbarUsd = hbarUsd;
  }
  const endHbar = hbarNow();
  return { hours, arms, next: { t: end, hbarUsd: endHbar, movePct: (endHbar / prevHbarUsd - 1) * 100 } };
}

export type AgentRow = {
  t: number;
  arm: string; // where the agent's liquidity sat this hour ("out" or "<poolId>:<widthId>")
  edge: number; // what that earned versus holding, after the cost of moving, $ per $1,000
  cost: number;
  action: Decision["action"];
  reason?: string; // kept for moves and exits
  pBest: Record<string, number>;
  belief: Record<string, number>; // believed hourly edge per range
};

export type AgentRun = {
  rows: AgentRow[];
  state: AgentState;
  // The decision for the hour after the last scored one: what the agent does now, when run live.
  next: Decision;
};

export function runAgent(
  scored: Scored,
  opts: {
    policy: Policy;
    costs: Costs;
    tuning?: Tuning;
    evalFrom?: number; // before this the agent only learns and holds nothing
    until?: number; // stop before this hour (to cut a training window)
    initial?: Pick<AgentState, "current" | "lastMoveAt" | "moves">;
    pools?: Record<number, PoolConfig>; // SaucerSwap's by default; lib/uniswap.ts passes Uniswap's
    asset?: string; // what the brake watches, "HBAR" by default
  },
): AgentRun {
  const tuning = opts.tuning ?? DEFAULT_TUNING;
  const { arms } = scored;
  const armById = new Map<string, Arm>([...arms.map((a) => [a.id, a] as const), ["out", OUT]]);
  const capitalUsd = opts.policy.maxCapitalUsd;
  const pools = opts.pools ?? POOLS;
  const asset = opts.asset;
  const moveCost = (from: Arm, to: Arm) => moveCostPer1k(from, to, (id) => pools[id].feePips, opts.costs.gasPerMoveUsd, capitalUsd);
  const state: AgentState = {
    current: opts.initial?.current ?? "out",
    lastMoveAt: opts.initial?.lastMoveAt ?? null,
    moves: [...(opts.initial?.moves ?? [])],
    beliefs: Object.fromEntries(arms.map((a) => [a.id, emptyBelief()])) as Record<string, Belief>,
  };
  const evalFrom = opts.evalFrom ?? scored.hours[0]?.t ?? 0;
  const until = opts.until ?? Infinity;
  const rows: AgentRow[] = [];

  for (const h of scored.hours) {
    if (h.t >= until) break;
    const live = h.t >= evalFrom;
    let d: Decision | null = null;
    let movedCost = 0;
    if (live) {
      d = decide(state, opts.policy, { now: h.t, lastHourMovePct: h.movePct, arms, moveCost, asset }, tuning);
      if (d.to !== state.current) {
        movedCost = moveCost(armById.get(state.current) ?? OUT, armById.get(d.to) ?? OUT);
        state.current = d.to;
        state.lastMoveAt = h.t;
        state.moves.push(h.t);
      }
    }
    for (const a of arms) state.beliefs[a.id] = update(state.beliefs[a.id], h.edges[a.id], tuning.gamma);
    if (!d) continue;
    rows.push({
      t: h.t,
      arm: state.current,
      edge: (state.current === "out" ? 0 : h.edges[state.current]) - movedCost,
      cost: movedCost,
      action: d.action,
      reason: d.action === "stay" ? undefined : d.reason,
      pBest: d.pBest,
      belief: d.edge,
    });
  }

  const cut = until !== Infinity;
  const nextT = cut ? until : scored.next.t;
  const movePct = cut ? scored.hours.find((h) => h.t === until)?.movePct ?? 0 : scored.next.movePct;
  const next = decide(state, opts.policy, { now: nextT, lastHourMovePct: movePct, arms, moveCost, asset }, tuning);
  return { rows, state, next };
}

export function loadSeries(read: (file: string) => string, poolIds: number[], dir = "data"): { series: PoolSeries[]; start: number; end: number } {
  const series: PoolSeries[] = [];
  let start = 0, end = Infinity;
  for (const id of poolIds) {
    const p = POOLS[id];
    const raw = JSON.parse(read(`${dir}/swaps-${p.network}-${p.poolId}.json`));
    start = Math.max(start, raw.start);
    end = Math.min(end, raw.end);
    series.push({ pool: p, swaps: (Object.values(raw.byDay) as Swap[][]).flat().sort((a, b) => a.t - b.t) });
  }
  return { series, start, end };
}

export function sum<T>(rows: T[], f: (r: T) => number): number {
  return rows.reduce((a, r) => a + f(r), 0);
}
