// Picks the agent's caution settings on the first half of the 30 days, then reports the second half.
// Train: learn Nov 4-7, judge Nov 7-19. Test: learn on everything before Nov 19, judge Nov 19-Dec 4.
// Usage: npx tsx scripts/sweep.ts
import { readFileSync, writeFileSync } from "node:fs";
import { scoreHours, runAgent, loadSeries, sum } from "../lib/replay";
import { DEFAULT_POLICY, type Tuning } from "../lib/agent";
import { POOL_IDS } from "../lib/pool";

const { series, start, end } = loadSeries((f) => readFileSync(f, "utf8"), POOL_IDS);
const costs = { gasPerMoveUsd: 0.05 };
const split = start + 15 * 86400;
const trainFrom = start + 3 * 86400;

const grid: Tuning[] = [];
for (const gamma of [0.85, 0.9, 0.95, 0.97, 0.99])
  for (const minHours of [6, 24])
    for (const confidence of [0.5, 0.7])
      for (const horizonH of [12, 48]) grid.push({ gamma, minHours, confidence, horizonH, cooldownH: 3 });

// Scoring is causal (hour h only sees swaps up to h), so one pass serves both windows.
const scored = scoreHours(series, start, end, { costs, worthFrom: split });
const f = (x: number) => x.toFixed(2).padStart(8);
const results = grid.map((tuning) => {
  const tr = runAgent(scored, { policy: DEFAULT_POLICY, costs, tuning, evalFrom: trainFrom, until: split });
  const te = runAgent(scored, { policy: DEFAULT_POLICY, costs, tuning, evalFrom: split });
  return {
    tuning,
    train: sum(tr.rows, (r) => r.edge),
    test: sum(te.rows, (r) => r.edge),
    testMoves: te.state.moves.length,
    testHoursByArm: te.rows.reduce((m: Record<string, number>, r) => ((m[r.arm] = (m[r.arm] ?? 0) + 1), m), {}),
  };
});
results.sort((a, b) => b.train - a.train);
const chosen = results[0];
const testHours = scored.hours.filter((h) => h.t >= split);
console.log("TEST window (Nov 19 to Dec 4): each range re-centred when the price leaves it, $ per $1,000 versus holding the same tokens");
const armTotals = scored.arms.map((a) => [a.label, sum(testHours, (h) => h.edges[a.id])] as const).sort((x, y) => y[1] - x[1]);
for (const [label, v] of armTotals) console.log("  ", label.padEnd(20), f(v));
console.log("   agent               ", f(chosen.test), "moves", chosen.testMoves, JSON.stringify(chosen.testHoursByArm));
const w = testHours[testHours.length - 1].worth!;
console.log("HBAR/USDC set-and-forget from Nov 19, $1,000 start: hold", f(w.hold), Object.entries(w.fixed).map(([k, v]) => `${k} ${f(v)}`).join(" "));
console.log("\nsettings ranked by TRAIN, with TEST:");
for (const r of results.slice(0, 12)) console.log(JSON.stringify(r.tuning), "train", f(r.train), "test", f(r.test), "moves", r.testMoves);
console.log("worst train:", JSON.stringify(results[results.length - 1].tuning), f(results[results.length - 1].train), f(results[results.length - 1].test));
const testSorted = [...results].sort((a, b) => a.test - b.test);
console.log("test across all 40 settings: min", f(testSorted[0].test), "median", f(testSorted[20].test), "max", f(testSorted[39].test));
writeFileSync("data/sweep.json", JSON.stringify({ split, trainFrom, chosen, all: results }, null, 2));
