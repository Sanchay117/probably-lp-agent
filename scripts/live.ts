// The hourly agent. Catches up on every SaucerSwap V2 swap since Nov 4 from the public mirror node,
// replays its beliefs with the same code and settings as the published replay, decides where $1,000 of
// liquidity should sit for the hour that just started, and writes that decision to its Hedera topic.
// Anyone can run it with --dry-run and get the same decision from the same public data.
// Usage: npx tsx --env-file-if-exists=.env scripts/live.ts [--dry-run]
import { readFileSync } from "node:fs";
import replayJson from "../generated/replay.json";
import { POOLS, POOL_IDS } from "../lib/pool";
import { syncPool } from "../lib/sync";
import { loadSeries, runAgent, scoreHours } from "../lib/replay";
import { DEFAULT_POLICY, DEFAULT_TUNING } from "../lib/agent";
import { compactHour, toScored, type ReplayFile } from "../lib/data";
import { hashscanMessage, readLog, toLogMessage } from "../lib/hcs";

const file = replayJson as unknown as ReplayFile;
const { start, split } = file.window;
const DIR = "data/live";
const topicId = process.env.HCS_TOPIC_ID;
const dry = process.argv.includes("--dry-run") || !topicId;
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";

const end = Math.floor(Date.now() / 1000 / 3600) * 3600; // the hour that just started
for (const id of POOL_IDS) console.log(`${POOLS[id].name}: ${await syncPool(POOLS[id], start, end, DIR)} swaps since ${iso(start)}`);

// Score every pool and range hour by hour, rounded the way the published replay is, then run the agent.
const { series } = loadSeries((f) => readFileSync(f, "utf8"), POOL_IDS, DIR);
const full = scoreHours(series, start, end, { costs: file.costs });
const scored = toScored({ hours: full.hours.map((h) => compactHour(h, full.arms, POOL_IDS)), arms: full.arms, pools: file.pools, next: full.next });
const run = runAgent(scored, { policy: DEFAULT_POLICY, costs: file.costs, tuning: DEFAULT_TUNING, evalFrom: split });

// The hours the published replay covers must come out the same; if not, the data or the code changed.
const published = new Map(file.agent.rows.map((r) => [r.t, r]));
const differ = run.rows.filter((r) => published.has(r.t) && (published.get(r.t)!.arm !== r.arm || published.get(r.t)!.action !== r.action));
console.log(differ.length ? `WARNING: ${differ.length} hours differ from the published replay, first ${iso(differ[0].t)}` : `matches the published replay on all ${published.size} hours it covers`);

const last = run.rows[run.rows.length - 1];
const msg = toLogMessage(run.next, { hbarUsd: scored.next.hbarUsd, lastEdge: last ? last.edge : null });
let json = JSON.stringify(msg);
// One HCS message holds 1,024 bytes; anything longer is split into chunks, which the site doesn't read.
while (Buffer.byteLength(json) > 1024 && msg.why.length > 80) {
  msg.why = msg.why.slice(0, msg.why.length - 43) + "...";
  json = JSON.stringify(msg);
}
console.log(`\ndecision for ${iso(msg.t)}: ${msg.do} -> ${msg.at}, ${Math.round(msg.sure * 100)}% sure, ${Buffer.byteLength(json)} bytes`);
console.log(msg.why);

if (dry) {
  console.log(`\n${topicId ? "--dry-run" : "HCS_TOPIC_ID not set"}: not posting. Message:\n${json}`);
} else {
  const [latest] = await readLog(topicId!, 1);
  if (latest && latest.t >= msg.t) {
    console.log(`\nalready logged for ${iso(latest.t)} as #${latest.seq}; nothing to post`);
  } else {
    const { submitMessage } = await import("../lib/hedera");
    const { seq, txId } = await submitMessage(topicId!, json);
    console.log(`\nlogged as #${seq} (${txId}): ${hashscanMessage(topicId!, seq)}`);
  }
}
