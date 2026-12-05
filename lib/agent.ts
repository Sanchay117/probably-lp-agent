// The decision: where your liquidity sits this hour (which pool, how wide, or out). Beliefs pick a
// candidate; six checks decide whether moving is worth it; your rule can always force it to sit out, or
// (stayIn) keep it in a pool it allows even when it isn't sure a pool beats holding.
import { OUT, type Arm } from "./lp";
import { mean, probBest, stderr, type Belief } from "./beliefs";

export type Policy = {
  rule: string; // the user's own words, quoted back in every decision
  maxCapitalUsd: number;
  allowedPools: number[]; // SaucerSwap pool ids the agent may use
  minHalfWidth: number; // narrowest range allowed, e.g. 0.05 for ±5%
  maxHalfWidth: number;
  sitOutIfHourMovePct: number | null; // sit out when HBAR moves more than this in an hour
  maxMovesPerDay: number;
  stayIn?: boolean; // never sit out by choice: always hold the best place the rule allows (the brake still applies)
};

export const DEFAULT_POLICY: Policy = {
  rule: "Up to $1,000 in HBAR/USDC, SAUCE/HBAR or HBARX/HBAR. At most 4 moves a day. Sit out if HBAR moves more than 3% in an hour.",
  maxCapitalUsd: 1000,
  allowedPools: [9, 2, 3],
  minHalfWidth: 0.01,
  maxHalfWidth: 0.2,
  sitOutIfHourMovePct: 3,
  maxMovesPerDay: 4,
};

// How cautious the agent is. Chosen on the first half of the replay window and tested on the second
// (scripts/sweep.ts), so the published replay numbers are out of sample.
export type Tuning = {
  gamma: number; // evidence decay per hour
  minHours: number; // hours of scored swaps before trusting a range
  confidence: number; // P(best) needed to move
  horizonH: number; // a move must pay for itself within this many hours
  cooldownH: number; // hours between moves
};

// Best of 40 settings on Nov 7 to 19 (scripts/sweep.ts, run 2026-12-04). Eight tied on the default rule;
// the tie went to the best mean over the example rules, on the same days. All 40 earned between $74 and
// $96 per $1,000 over holding on the unseen Nov 19 to Dec 4 window.
export const DEFAULT_TUNING: Tuning = { gamma: 0.99, minHours: 6, confidence: 0.7, horizonH: 48, cooldownH: 3 };

export type AgentState = {
  current: string; // arm id held now ("out" or "<poolId>:<widthId>")
  lastMoveAt: number | null; // unix seconds
  moves: number[]; // times of recent moves
  beliefs: Record<string, Belief>; // one per pool and width (sitting out needs none: its edge is 0)
};

export type Check = { name: string; pass: boolean; detail: string };

export type Decision = {
  at: number;
  from: string;
  to: string;
  action: "stay" | "move" | "sit_out";
  pBest: Record<string, number>;
  edge: Record<string, number>; // believed hourly edge, $ per $1,000
  se: Record<string, number>; // how unsure each believed edge is (its standard error), $ per $1,000
  checks: Check[];
  reason: string;
};

const money = (x: number) => `${x < 0 ? "-" : ""}$${Math.abs(x) >= 0.01 ? Math.abs(x).toFixed(2) : Math.abs(x).toFixed(3)}`;
// 4,000 draws can't show certainty, so the ends read "over 99%" and "under 1%".
export const pct = (x: number) => (x >= 0.995 ? "over 99%" : x < 0.005 ? "under 1%" : `${Math.round(x * 100)}%`);

// A price move to one decimal, or more when one would round it onto the limit it broke ("1.5%, more than your
// 1.5% limit" reads as a mistake; 1.53% doesn't).
function pctOver(x: number, limit: number | null): string {
  if (limit === null || x <= limit) return x.toFixed(1);
  for (let d = 1; d < 4; d++) if (Number(x.toFixed(d)) > limit) return x.toFixed(d);
  return x.toFixed(4);
}
// How each check reads when it fails, in a sentence that starts "but ...".
const FAILED: Record<string, string> = {
  "Enough evidence": "there isn't enough evidence yet",
  Confident: "it isn't sure enough",
  "Pays for itself": "the move wouldn't pay for itself",
  Cooldown: "it moved too recently",
  "Daily limit": "the daily move limit is used up",
  "Calm market": "the market isn't calm",
};

export function allowedArm(arm: Arm, policy: Policy): boolean {
  if (arm.id === "out") return true;
  return policy.allowedPools.includes(arm.poolId!) && arm.halfWidth! >= policy.minHalfWidth - 1e-9 && arm.halfWidth! <= policy.maxHalfWidth + 1e-9;
}

// Rough cost of a move, per $1,000: swapping into the new pool's token mix pays that pool's fee on about
// half the value (a whole extra swap when the pool changes), plus network fees to burn and mint.
export function moveCostPer1k(from: Arm, to: Arm, feePips: (poolId: number) => number, gasPerMoveUsd: number, capitalUsd: number): number {
  if (to.id === "out") return (gasPerMoveUsd / 2) * (1000 / capitalUsd);
  const fee = feePips(to.poolId!) / 1e6;
  const changingPool = from.id !== "out" && from.poolId !== to.poolId;
  return 1000 * fee * (changingPool ? 1 : 0.5) + (gasPerMoveUsd * 1000) / capitalUsd;
}

export function decide(
  state: AgentState,
  policy: Policy,
  // asset: what the brake watches (HBAR on SaucerSwap, ETH on Uniswap's ETH/USDC pools)
  ctx: { now: number; lastHourMovePct: number; arms: Arm[]; moveCost: (from: Arm, to: Arm) => number; seed?: number; asset?: string },
  tuning: Tuning = DEFAULT_TUNING,
): Decision {
  const { horizonH, cooldownH, minHours, confidence } = tuning;
  const asset = ctx.asset ?? "HBAR";
  const byId = new Map(ctx.arms.map((a) => [a.id, a]));
  byId.set("out", OUT);
  const label = (id: string) => byId.get(id)?.label ?? id;
  const allowed = new Set(ctx.arms.filter((a) => allowedArm(a, policy)).map((a) => a.id));
  const beliefs = Object.fromEntries(Object.entries(state.beliefs).filter(([id]) => allowed.has(id)));
  // A rule that says to stay in takes sitting out off the table, so the draws pick among the allowed places only.
  const stayIn = !!policy.stayIn && Object.keys(beliefs).length > 0;
  const pBest = probBest(beliefs, stayIn ? {} : { out: 0 }, 4000, ctx.seed ?? Math.floor(ctx.now / 3600));
  const edge: Record<string, number> = { out: 0 };
  const se: Record<string, number> = { out: 0 };
  for (const [id, b] of Object.entries(state.beliefs)) {
    edge[id] = mean(b);
    se[id] = stderr(b);
  }

  const from = state.current;
  const base = { at: ctx.now, from, pBest, edge, se };
  const rule = `Your rule: "${policy.rule}"`;

  // The user's brake comes first and needs no other check: sitting out is always allowed.
  const brake = policy.sitOutIfHourMovePct;
  const moved = pctOver(Math.abs(ctx.lastHourMovePct), brake);
  if (brake !== null && Math.abs(ctx.lastHourMovePct) > brake) {
    const checks = [{ name: "Calm market", pass: false, detail: `${asset} moved ${moved}% in the last hour (limit ${brake}%)` }];
    if (from === "out") return { ...base, to: "out", action: "stay", checks, reason: `Still sitting out. ${asset} moved ${moved}% in the last hour. ${rule}` };
    return { ...base, to: "out", action: "sit_out", checks, reason: `Pulled out of ${label(from)} and sat out. ${asset} moved ${moved}% in the last hour, more than your ${brake}% limit. ${rule}` };
  }

  // A position the rule no longer allows (the user changed it) has to go, whatever the beliefs say.
  const forced = from !== "out" && !allowed.has(from);

  const candidate = Object.entries(pBest).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "out";
  const sinceMoveH = state.lastMoveAt === null ? Infinity : (ctx.now - state.lastMoveAt) / 3600;
  const movesToday = state.moves.filter((t) => ctx.now - t < 86400).length;
  const fromArm = byId.get(from) ?? OUT;
  const toArm = byId.get(candidate) ?? OUT;
  const cost = ctx.moveCost(fromArm, toArm);
  const gainPerDay = (edge[candidate] - (forced ? 0 : edge[from] ?? 0)) * horizonH;
  const n = candidate === "out" ? Infinity : state.beliefs[candidate]?.n ?? 0;

  const checks: Check[] = [
    { name: "Enough evidence", pass: n >= minHours, detail: candidate === "out" ? "sitting out needs no data" : `${n} hours of swaps scored (need ${minHours})` },
    { name: "Confident", pass: pBest[candidate] >= confidence, detail: `${pct(pBest[candidate])} sure ${label(candidate)} is best (need ${pct(confidence)})` },
    candidate === from
      ? { name: "Pays for itself", pass: true, detail: "already there, no move to pay for" }
      : { name: "Pays for itself", pass: gainPerDay >= cost, detail: `expected gain ${money(gainPerDay)} over ${horizonH} h per $1,000 vs move cost ${money(cost)}` },
    { name: "Cooldown", pass: sinceMoveH >= cooldownH, detail: sinceMoveH === Infinity ? "no recent move" : `last move ${sinceMoveH.toFixed(1)} h ago (wait ${cooldownH} h)` },
    { name: "Daily limit", pass: movesToday < policy.maxMovesPerDay, detail: `${movesToday} of ${policy.maxMovesPerDay} moves used in 24 h` },
    { name: "Calm market", pass: true, detail: brake === null ? "no limit set" : `${asset} moved ${moved}% in the last hour (limit ${brake}%)` },
  ];

  if (forced && stayIn) {
    return { ...base, to: candidate, action: "move", checks, reason: `Moved from ${label(from)} to ${label(candidate)}: your rule no longer allows ${label(from)} and keeps the money in a pool. ${rule}` };
  }
  if (forced) {
    return { ...base, to: "out", action: "sit_out", checks, reason: `Pulled out of ${label(from)}: your rule no longer allows it. ${rule}` };
  }
  // Sitting out while the rule says to stay in: go in now, to the place it's surest about, whatever the checks say.
  if (stayIn && from === "out" && candidate !== "out") {
    return {
      ...base, to: candidate, action: "move", checks,
      reason: `Moved in to ${label(candidate)} because your rule keeps the money in a pool. Of the places it allows, I'm ${pct(pBest[candidate])} sure this is the best, at about ${money(edge[candidate] ?? 0)} an hour per $1,000 against holding. ${rule}`,
    };
  }

  const per = (id: string) => `${label(id)} ${money(edge[id] ?? 0)}`;
  if (candidate === from) {
    if (from === "out") {
      const best = Object.entries(edge).filter(([id]) => allowed.has(id)).sort((a, b) => b[1] - a[1])[0];
      return { ...base, to: from, action: "stay", checks, reason: best ? `Sitting out. Its best option, ${label(best[0])}, is worth about ${money(best[1])} an hour per $1,000 against holding, and only ${pct(1 - pBest.out)} likely to beat it.` : "Sitting out. Your rule allows no pools." };
    }
    if (stayIn) return { ...base, to: from, action: "stay", checks, reason: `Staying in ${label(from)}, as your rule keeps the money in a pool. Of the places it allows, it is ${pct(pBest[from])} likely to be the best, at about ${money(edge[from])} an hour per $1,000 against holding.` };
    return { ...base, to: from, action: "stay", checks, reason: `Staying in ${label(from)}. It is ${pct(pBest[from])} likely to be the best place, earning about ${money(edge[from])} an hour per $1,000 more than holding.` };
  }

  const failed = checks.filter((c) => !c.pass);
  if (failed.length) {
    return {
      ...base, to: from, action: "stay", checks,
      // The sentence already says how sure it is, so a failed Confident check only adds the bar it missed.
      reason: `${from === "out" ? "Sitting out" : `Staying in ${label(from)}`}. ${label(candidate)} looks better (${pct(pBest[candidate])} sure), but ${failed.map((c) => `${FAILED[c.name] ?? c.name} (${c.name === "Confident" ? `it needs ${pct(confidence)}` : c.detail})`).join("; ")}.`,
    };
  }

  const payback = gainPerDay > 0 ? cost / (gainPerDay / horizonH) : Infinity;
  return {
    ...base, to: candidate, action: candidate === "out" ? "sit_out" : "move", checks,
    reason: candidate === "out"
      ? `Sat out of ${label(from)}. It has been earning ${money(edge[from] ?? 0)} an hour per $1,000 versus holding, and I'm ${pct(pBest.out)} sure no pool or range beats holding right now.`
      : `Moved ${from === "out" ? "in" : `from ${label(from)}`} to ${label(candidate)}: ${money(edge[candidate])} an hour per $1,000 versus holding${from === "out" ? "" : `, against ${per(from)}`}. I'm ${pct(pBest[candidate])} sure it's the best place now. The move costs ${money(cost)} per $1,000 and pays back in about ${Math.ceil(payback)} h.`,
  };
}
