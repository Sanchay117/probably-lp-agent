// Scores every pool and range against 30 days of real swaps, then runs the agent with the settings the
// sweep chose on Nov 7 to 19, judged only on Nov 19 to Dec 4. Writes generated/replay.json for the site.
// Usage: npx tsx scripts/backtest.ts
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { scoreHours, runAgent, loadSeries, sum } from "../lib/replay";
import { DEFAULT_POLICY, DEFAULT_TUNING } from "../lib/agent";
import { POOL_IDS, POOLS } from "../lib/pool";
import { MEASURED_COSTS } from "../lib/lp";
import { compactHour, compactRow, round, toScored, type ReplayFile } from "../lib/data";

const { series, start, end } = loadSeries((f) => readFileSync(f, "utf8"), POOL_IDS);
const costs = MEASURED_COSTS;
const split = start + 15 * 86400;
const trainFrom = start + 3 * 86400;
const sweep = JSON.parse(readFileSync("data/sweep.json", "utf8"));
if (JSON.stringify(sweep.chosen.tuning) !== JSON.stringify(DEFAULT_TUNING)) throw new Error("DEFAULT_TUNING differs from the sweep's choice; run scripts/sweep.ts and update lib/agent.ts");

const full = scoreHours(series, start, end, { costs, worthFrom: split });
const pools = POOL_IDS.map((id) => ({
  poolId: id, name: POOLS[id].name, contractId: POOLS[id].contractId, feePct: POOLS[id].feePips / 1e4,
  swaps: series.find((s) => s.pool.poolId === id)!.swaps.filter((w) => w.t >= start && w.t < end).length,
}));
const hours = full.hours.map((h) => compactHour(h, full.arms, POOL_IDS));
// Run the agent on the rounded numbers, exactly as the site will.
const scored = toScored({ hours, arms: full.arms, pools, next: full.next });
const run = runAgent(scored, { policy: DEFAULT_POLICY, costs, tuning: DEFAULT_TUNING, evalFrom: split });

const test = full.hours.filter((h) => h.t >= split);
const totals: ReplayFile["totals"] = {};
for (const a of full.arms) {
  const edge = sum(test, (h) => h.edges[a.id]);
  const fees = sum(test, (h) => h.parts![a.id].fees);
  const rewards = sum(test, (h) => h.parts![a.id].rewards);
  const cost = sum(test, (h) => h.parts![a.id].cost);
  totals[a.id] = { edge: round(edge, 2), fees: round(fees, 2), rewards: round(rewards, 2), cost: round(cost, 2), priceMoves: round(edge - fees - rewards + cost, 2) };
}
const testsSorted = (sweep.all as { test: number }[]).map((r) => r.test).sort((a, b) => a - b);

const file: ReplayFile = {
  generatedAt: new Date().toISOString(),
  window: { start, end, trainFrom, split },
  pools,
  arms: full.arms,
  policy: DEFAULT_POLICY,
  tuning: DEFAULT_TUNING,
  costs,
  sweep: { settings: testsSorted.length, testMin: round(testsSorted[0], 2), testMedian: round(testsSorted[Math.floor(testsSorted.length / 2)], 2), testMax: round(testsSorted.at(-1)!, 2), train: round(sweep.chosen.train, 2) },
  hours,
  next: full.next,
  agent: { rows: run.rows.map((r) => compactRow(r, full.arms)), next: run.next, total: round(sum(run.rows, (r) => r.edge), 2), moves: run.state.moves.length },
  totals,
  worth: {
    t: test.map((h) => h.t),
    hold: test.map((h) => round(h.worth!.hold, 2)),
    fixed: Object.fromEntries(Object.keys(test[0].worth!.fixed).map((k) => [k, test.map((h) => round(h.worth!.fixed[k], 2))])),
  },
};
mkdirSync("generated", { recursive: true });
writeFileSync("generated/replay.json", JSON.stringify(file));

const iso = (t: number) => new Date(t * 1000).toISOString().slice(5, 16).replace("T", " ");
console.log(`window ${iso(start)} to ${iso(end)} UTC, test from ${iso(split)}; swaps`, pools.map((p) => `${p.name} ${p.swaps}`).join(", "));
console.log("agent, test window:", file.agent.total, "per $1,000 over holding;", file.agent.moves, "moves");
for (const r of run.rows.filter((r) => r.action !== "stay")) console.log(" ", iso(r.t), r.action.padEnd(7), r.reason);
console.log("next hour:", run.next.action, run.next.to, "|", run.next.reason);
console.log("\nwhere each range's test-window edge came from ($ per $1,000):");
for (const [id, v] of Object.entries(totals).sort((a, b) => b[1].edge - a[1].edge)) console.log(" ", id.padEnd(8), JSON.stringify(v));
console.log("\nfile size", (JSON.stringify(file).length / 1024).toFixed(0), "KB");
