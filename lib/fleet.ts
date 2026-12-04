// The fleet: several Probably agents, each the same learner under a different rule, competing on live
// mainnet swaps. Each one is a subname of the parent ENS name; its rule and track record live in its text
// records. Every generation the weakest is pruned and the strongest spawns a variant with one setting changed.
import { DEFAULT_POLICY, DEFAULT_TUNING, type Policy } from "./agent";
import { describe, parsePlain, toPolicy } from "./rule";
import { runAgent, sum, type Scored } from "./replay";
import { POOLS } from "./pool";
import type { Costs } from "./lp";

export type Agent = { label: string; policy: Policy; generation: number; parent: string | null; born: string };

// The first generation: the default rule and five rules people type into the site's rule box.
export const SEED: { label: string; rule: string }[] = [
  { label: "default", rule: DEFAULT_POLICY.rule },
  { label: "wide", rule: "Only ranges of ±10% or wider." },
  { label: "sauce", rule: "SAUCE/HBAR only, ±2.5% to ±10%." },
  { label: "calm", rule: "Sit out whenever HBAR moves more than 1.5% in an hour." },
  { label: "twice", rule: "Any pool, at most 2 moves a day, no price limit." },
  { label: "usdc", rule: "Only HBAR/USDC, never tighter than ±5%." },
];
export const ANCHOR = "default"; // the agent that trades on testnet and logs to HCS; never pruned

export const policyOf = (rule: string): Policy => (rule === DEFAULT_POLICY.rule ? DEFAULT_POLICY : toPolicy(parsePlain(rule), rule));

// Fitness: dollars per $1,000 over holding in the last `days` days of live swaps, trading under its rule.
export function fitness(scored: Scored, policy: Policy, costs: Costs, from: number) {
  const run = runAgent(scored, { policy, costs, tuning: DEFAULT_TUNING, evalFrom: from });
  return { edge: Math.round(sum(run.rows, (r) => r.edge) * 100) / 100, moves: run.state.moves.length, now: run.next.to };
}

// A small deterministic random source, so a generation can be re-derived from its number.
function rng(seed: number) {
  let a = Math.imul(seed, 2654435761) >>> 0; // mulberry32, so nearby seeds give unrelated draws
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WIDTHS = [0.01, 0.025, 0.05, 0.1, 0.2];
const BRAKES: (number | null)[] = [null, 1, 1.5, 2, 3, 5];
const MOVES = [1, 2, 4, 8];

// One child of `p`, with exactly one setting changed. Returns the policy, a short tag for its name and the
// change in words.
export function mutate(p: Policy, seed: number): { policy: Policy; tag: string; change: string } {
  const r = rng(seed);
  const pick = <T,>(xs: T[], not: T) => {
    const options = xs.filter((x) => x !== not);
    return options[Math.floor(r() * options.length)];
  };
  const pct = (x: number) => `±${+(x * 100).toFixed(1)}%`;
  const kind = ["brake", "moves", "narrow", "wide", "pools"][Math.floor(r() * 5)];
  const c: Policy = { ...p, allowedPools: [...p.allowedPools] };
  let tag = kind;
  let change = "";
  if (kind === "brake") {
    c.sitOutIfHourMovePct = pick(BRAKES, p.sitOutIfHourMovePct);
    tag = c.sitOutIfHourMovePct === null ? "nobrake" : `brake${String(c.sitOutIfHourMovePct).replace(".", "")}`;
    const was = p.sitOutIfHourMovePct === null ? "never" : `above ${p.sitOutIfHourMovePct}%`;
    change = c.sitOutIfHourMovePct === null ? `never sits out for price (was ${was})` : `sits out when HBAR moves more than ${c.sitOutIfHourMovePct}% in an hour (was ${was})`;
  } else if (kind === "moves") {
    c.maxMovesPerDay = pick(MOVES, p.maxMovesPerDay);
    tag = `moves${c.maxMovesPerDay}`;
    change = `at most ${c.maxMovesPerDay} moves a day (was ${p.maxMovesPerDay})`;
  } else if (kind === "narrow") {
    c.minHalfWidth = pick(WIDTHS.filter((w) => w <= p.maxHalfWidth), p.minHalfWidth) ?? p.minHalfWidth;
    tag = `min${String(c.minHalfWidth * 100).replace(".", "")}`;
    change = `ranges from ${pct(c.minHalfWidth)} (was ${pct(p.minHalfWidth)})`;
  } else if (kind === "wide") {
    c.maxHalfWidth = pick(WIDTHS.filter((w) => w >= p.minHalfWidth), p.maxHalfWidth) ?? p.maxHalfWidth;
    tag = `max${String(c.maxHalfWidth * 100).replace(".", "")}`;
    change = `ranges up to ${pct(c.maxHalfWidth)} (was ${pct(p.maxHalfWidth)})`;
  } else {
    const all = [9, 2, 3];
    const flip = all[Math.floor(r() * 3)];
    c.allowedPools = p.allowedPools.includes(flip) ? p.allowedPools.filter((x) => x !== flip) : [...p.allowedPools, flip];
    if (c.allowedPools.length === 0) c.allowedPools = [flip];
    tag = `${p.allowedPools.includes(flip) ? "no" : "plus"}${POOLS[flip].name.split("/")[0].toLowerCase()}`;
    change = `${p.allowedPools.includes(flip) ? "drops" : "adds"} ${POOLS[flip].name}`;
  }
  c.rule = describe(c);
  return { policy: c, tag, change };
}

// One entry of the parent's `probably.history` record, newest first.
export type Generation = {
  g: number;
  at: string; // ISO time, minutes
  seeded?: string[];
  pruned?: { label: string; edge: number };
  best?: { label: string; edge: number };
  child?: { label: string; edge: number; change: string };
};

// Text records for one agent (ENSIP-26 keys plus our own `probably.*` keys).
export function agentRecords(a: Agent, site: string, extra: Record<string, string> = {}): Record<string, string> {
  const p = a.policy;
  const context = {
    what: "A Probably LP agent: each hour it picks where liquidity should sit in SaucerSwap V2 (Hedera), under this rule.",
    rule: p.rule,
    settings: {
      pools: p.allowedPools.map((id) => POOLS[id].name),
      ranges: [`±${p.minHalfWidth * 100}%`, `±${p.maxHalfWidth * 100}%`],
      sitOutIfHbarMovesPct: p.sitOutIfHourMovePct,
      maxMovesPerDay: p.maxMovesPerDay,
    },
    generation: a.generation,
    parent: a.parent,
    born: a.born,
  };
  return {
    description: `Probably agent: ${describe(p)}`,
    "agent-context": JSON.stringify(context),
    "agent-endpoint[web]": `${site}#fleet`,
    ...extra,
  };
}

// Read an agent back from its agent-context record.
export function agentFromContext(label: string, json: string): Agent | null {
  try {
    const c = JSON.parse(json) as { rule: string; generation: number; parent: string | null; born: string; settings: { pools: string[]; ranges: string[]; sitOutIfHbarMovesPct: number | null; maxMovesPerDay: number } };
    const ids: Record<string, number> = { "HBAR/USDC": 9, "SAUCE/HBAR": 2, "HBARX/HBAR": 3 };
    const pct = (s: string) => Number(s.replace(/[±%]/g, "")) / 100;
    const policy: Policy = label === ANCHOR ? DEFAULT_POLICY : {
      rule: c.rule,
      maxCapitalUsd: 1000,
      allowedPools: c.settings.pools.map((n) => ids[n]).filter((x) => x !== undefined),
      minHalfWidth: pct(c.settings.ranges[0]),
      maxHalfWidth: pct(c.settings.ranges[1]),
      sitOutIfHourMovePct: c.settings.sitOutIfHbarMovesPct,
      maxMovesPerDay: c.settings.maxMovesPerDay,
    };
    return { label, policy, generation: c.generation, parent: c.parent, born: c.born };
  } catch {
    return null;
  }
}
