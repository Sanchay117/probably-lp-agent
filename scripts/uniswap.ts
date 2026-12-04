// The same agent, unchanged, on Uniswap v3's two ETH/USDC pools on Ethereum, over the same 30 days as the
// Hedera replay. The settings were picked on Hedera's Nov 7 to 19 swaps and never tuned on Ethereum, so the
// Nov 19 to Dec 4 result is out of sample twice over: other days and another chain.
// Usage:
//   npx tsx scripts/uniswap.ts fetch    # every Swap of both pools from a public RPC into data/uniswap/ (a few minutes)
//   npx tsx scripts/uniswap.ts replay   # score, run the agent, write generated/uniswap.json for the site
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { DEFAULT_TUNING, type Policy } from "../lib/agent";
import { round, type ReplayFile } from "../lib/data";
import { WIDTHS } from "../lib/lp";
import { runAgent, sum } from "../lib/replay";
import { UNI_POOLS, UNI_POOL_IDS, blockAt, fetchUniSwaps, packSwaps, scoreUniswap, unpackSwaps } from "../lib/uniswap";

const cmd = process.argv[2] ?? "replay";
const replay = JSON.parse(readFileSync("generated/replay.json", "utf8")) as ReplayFile;
const { start, end, split } = replay.window;
const file = (id: number) => `data/uniswap/swaps-${id}.json`;
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ");

export const UNI_POLICY: Policy = {
  rule: "Up to $1,000 in ETH/USDC 0.05% or 0.3%. At most 4 moves a day. Sit out if ETH moves more than 3% in an hour.",
  maxCapitalUsd: 1000,
  allowedPools: UNI_POOL_IDS,
  minHalfWidth: 0.01,
  maxHalfWidth: 0.2,
  sitOutIfHourMovePct: 3,
  maxMovesPerDay: 4,
};

if (cmd === "fetch") {
  mkdirSync("data/uniswap", { recursive: true });
  // From an hour before the window, so the first hour starts from the pool's real price and liquidity.
  const fromBlock = await blockAt(start - 3600);
  const toBlock = (await blockAt(end)) - 1;
  console.log(`window ${iso(start)} to ${iso(end)} UTC = blocks ${fromBlock} to ${toBlock}`);
  for (const id of UNI_POOL_IDS) {
    const pool = UNI_POOLS[id];
    const t0 = Date.now();
    const { swaps, feeChanges } = await fetchUniSwaps(pool, fromBlock, toBlock, console.log);
    writeFileSync(file(id), JSON.stringify({ pool: pool.contractId, start, end, fromBlock, toBlock, feeChanges, swaps: packSwaps(swaps) }));
    console.log(`${pool.name}: ${swaps.length} swaps, ${feeChanges.length} protocol fee changes, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  }
} else if (cmd === "replay") {
  const series = UNI_POOL_IDS.map((id) => {
    if (!existsSync(file(id))) throw new Error(`run: npx tsx scripts/uniswap.ts fetch`);
    const raw = JSON.parse(readFileSync(file(id), "utf8"));
    if (raw.start !== start || raw.end !== end) throw new Error(`${file(id)} is for another window; fetch again`);
    if (raw.feeChanges.length) throw new Error(`protocol fee changed inside the window: ${raw.feeChanges.join("; ")}`);
    return { pool: UNI_POOLS[id], swaps: unpackSwaps(raw.swaps) };
  });
  const gas = JSON.parse(readFileSync("data/uniswap-gas.json", "utf8")) as { gasPerMove: number; gwei: number; ethUsd: number; usd: number; note: string };
  const costs = { gasPerMoveUsd: round(gas.usd, 2) };
  const scored = scoreUniswap(series, start, end, { costs, worthFrom: split });
  const run = runAgent(scored, { policy: UNI_POLICY, costs, tuning: DEFAULT_TUNING, evalFrom: split, pools: UNI_POOLS, asset: "ETH" });
  const test = scored.hours.filter((h) => h.t >= split);
  const totals: ReplayFile["totals"] = {};
  for (const a of scored.arms) {
    const edge = sum(test, (h) => h.edges[a.id]);
    const fees = sum(test, (h) => h.parts![a.id].fees);
    const cost = sum(test, (h) => h.parts![a.id].cost);
    totals[a.id] = { edge: round(edge, 2), fees: round(fees, 2), rewards: 0, cost: round(cost, 2), priceMoves: round(edge - fees + cost, 2) };
  }
  // Hours in each place, for "where the agent sat", and the spans it sat out (shaded on the chart).
  const held: Record<string, number> = {};
  const outSpans: [number, number][] = [];
  for (const r of run.rows) {
    held[r.arm] = (held[r.arm] ?? 0) + 1;
    if (r.arm !== "out") continue;
    const last = outSpans[outSpans.length - 1];
    if (last && last[1] === r.t) last[1] = r.t + 3600;
    else outSpans.push([r.t, r.t + 3600]);
  }
  // How close it came to entering: its surest hour, and how many hours each range was its top pick.
  const tops = run.rows.map((r) => {
    const [id, p] = Object.entries(r.pBest).filter(([k]) => k !== "out").sort((x, y) => y[1] - x[1])[0] ?? ["out", 0];
    return { t: r.t, id, p };
  });
  const peak = tops.reduce((x, y) => (y.p > x.p ? y : x), tops[0]);
  const leaned: Record<string, number> = {};
  for (const x of tops) leaned[x.id] = (leaned[x.id] ?? 0) + 1;
  let cum = 0;
  const out = {
    generatedAt: new Date().toISOString(),
    window: { start, end, split },
    pools: UNI_POOL_IDS.map((id) => ({
      poolId: id, name: UNI_POOLS[id].name, address: UNI_POOLS[id].contractId, feePct: UNI_POOLS[id].feePips / 1e4, lpShare: UNI_POOLS[id].lpShare,
      swaps: series.find((s) => s.pool.poolId === id)!.swaps.filter((w) => w.t >= start && w.t < end).length,
      testSwaps: series.find((s) => s.pool.poolId === id)!.swaps.filter((w) => w.t >= split && w.t < end).length,
    })),
    arms: scored.arms,
    policy: UNI_POLICY,
    tuning: DEFAULT_TUNING,
    gas,
    agent: {
      total: round(sum(run.rows, (r) => r.edge), 2),
      moves: run.state.moves.length,
      held,
      outSpans,
      peak: { t: peak.t, arm: peak.id, p: round(peak.p, 3) },
      leaned,
      next: run.next,
      // Cumulative $ per $1,000 over holding, hour by hour, and what it did when it acted.
      path: run.rows.map((r) => round((cum += r.edge), 2)),
      acts: run.rows.filter((r) => r.action !== "stay").map((r) => ({ t: r.t, action: r.action, to: r.arm, reason: r.reason })),
    },
    t: test.map((h) => h.t),
    eth: test.map((h) => round(h.hbarUsd, 2)),
    // Each range's running total, $ per $1,000 over holding, hour by hour (for the chart).
    paths: Object.fromEntries(scored.arms.map((a) => {
      let c = 0;
      return [a.id, test.map((h) => round((c += h.edges[a.id]), 2))];
    })),
    totals,
    worth: { hold: test.map((h) => round(h.worth!.hold, 2)), fixed: Object.fromEntries(WIDTHS.map((w) => [w.id, test.map((h) => round(h.worth!.fixed[w.id], 2))])) },
  };
  writeFileSync("generated/uniswap.json", JSON.stringify(out));

  console.log(`window ${iso(start)} to ${iso(end)} UTC, judged from ${iso(split)}; swaps`, out.pools.map((p) => `${p.name} ${p.swaps}`).join(", "));
  console.log(`move cost $${costs.gasPerMoveUsd} (${gas.note})`);
  console.log(`agent: ${out.agent.total} per $1,000 over holding, ${out.agent.moves} moves; hours held:`, JSON.stringify(held));
  console.log(`surest hour: ${iso(peak.t)}, ${Math.round(peak.p * 100)}% sure ${peak.id} was best; top pick by hours:`, JSON.stringify(leaned));
  for (const a of out.agent.acts) console.log(" ", iso(a.t), a.action.padEnd(7), a.reason);
  console.log("next hour:", run.next.action, run.next.to, "|", run.next.reason);
  console.log("\neach range left alone and re-centred when out of range, $ per $1,000 over holding:");
  for (const [id, v] of Object.entries(totals).sort((a, b) => b[1].edge - a[1].edge)) console.log(" ", scored.arms.find((a) => a.id === id)!.label.padEnd(22), JSON.stringify(v));
  const last = out.worth.hold.length - 1;
  console.log(`\nset and forget in ETH/USDC 0.05% from ${iso(split)}: hold $${out.worth.hold[last]}`, WIDTHS.map((w) => `${w.label} $${out.worth.fixed[w.id][last]}`).join(", "));
  console.log("file size", (JSON.stringify(out).length / 1024).toFixed(0), "KB");
} else {
  throw new Error(`unknown command ${cmd}`);
}
