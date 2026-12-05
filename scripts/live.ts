// The hourly agent. Catches up on every SaucerSwap V2 swap since Nov 4 from the public mirror node,
// replays its beliefs with the same code and settings as the published replay, decides where $1,000 of
// liquidity should sit for the hour that just started, places that decision with a small position on
// SaucerSwap V2 testnet, and writes the decision and its transactions to its Hedera topic.
// Anyone can run it with --dry-run (or without a key) and get the same decision from the same public data.
// Usage: npx tsx --env-file-if-exists=.env scripts/live.ts [--dry-run]
import { readFileSync } from "node:fs";
import replayJson from "../generated/replay.json";
import { POOLS, POOL_IDS } from "../lib/pool";
import { syncPool } from "../lib/sync";
import { loadSeries, runAgent, scoreHours } from "../lib/replay";
import { DEFAULT_POLICY, DEFAULT_TUNING } from "../lib/agent";
import { compactHour, toScored, type ReplayFile } from "../lib/data";
import { DEFAULT_TOPIC, hashscanTx, readLog, recentreWhy, toLogMessage, type LogMessage, type TestnetExec } from "../lib/hcs";

const file = replayJson as unknown as ReplayFile;
const { start, split } = file.window;
const DIR = "data/live";
const topicId = process.env.HCS_TOPIC_ID || DEFAULT_TOPIC;
const hasKey = Boolean(process.env.HEDERA_PRIVATE_KEY);
const dry = process.argv.includes("--dry-run") || !hasKey;
const SIZE_HBAR = Number(process.env.TESTNET_POSITION_HBAR || 20); // testnet position size
const RESERVE_HBAR = 10; // kept back for fees; below size + reserve it holds HBAR instead of opening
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
const msg: LogMessage = toLogMessage(run.next, { hbarUsd: scored.next.hbarUsd, lastEdge: last ? last.edge : null });
console.log(`\ndecision for ${iso(msg.t)}: ${msg.do} -> ${msg.at}, ${Math.round(msg.sure * 100)}% sure`);
console.log(msg.why);

// One HCS message holds 1,024 bytes; anything longer is split into chunks, which the site doesn't read.
function fit(m: LogMessage): string {
  let json = JSON.stringify(m);
  while (Buffer.byteLength(json) > 1024 && m.why.length > 80) {
    m.why = m.why.slice(0, m.why.length - 43) + "...";
    json = JSON.stringify(m);
  }
  return json;
}

// Hold the decided place on SaucerSwap testnet. Whatever landed is reported even if a later step fails.
async function trade(armId: string): Promise<TestnetExec> {
  const { operator } = await import("../lib/hedera");
  const { heldPositions, placeOnTestnet } = await import("../lib/saucer");
  const { client, key, accountId } = await operator();
  const txs: { what: string; txId: string; fee: number; gas: number }[] = [];
  const fees = () => Math.round(txs.reduce((s, t) => s + t.fee, 0) * 1e4) / 1e4;
  try {
    const r = await placeOnTestnet(client, accountId, `0x${key.publicKey.toEvmAddress()}`, armId, { sizeHbar: SIZE_HBAR, reserveHbar: RESERVE_HBAR }, txs);
    return { arm: r.arm, pos: r.pos, tx: txs.map((t) => [t.what.split(" ")[0], t.txId]), fee: fees(), note: r.note };
  } catch (e) {
    const held = await heldPositions(accountId).catch(() => []);
    return { arm: held[0]?.arm ?? "out", pos: held[0]?.serial ?? null, tx: txs.map((t) => [t.what.split(" ")[0], t.txId]), fee: fees(), err: (e as Error).message.slice(0, 200) };
  } finally {
    for (const t of txs) console.log(`  ${t.what}: ${t.fee.toFixed(4)} HBAR${t.gas ? `, ${t.gas} gas` : ""} ${hashscanTx(t.txId)}`);
    client.close();
  }
}

// QUIET_MINUTES=40-55 leaves those minutes of every hour to another runner, checked right before acting.
const [quietFrom, quietTo] = (process.env.QUIET_MINUTES || "").split("-").map(Number);
const minute = new Date().getUTCMinutes();

if (dry) {
  console.log(`\n${hasKey ? "--dry-run" : "HEDERA_PRIVATE_KEY not set"}: not trading or posting. Message:\n${fit(msg)}`);
} else if (minute >= quietFrom && minute < quietTo) {
  console.log(`\nminutes ${quietFrom} to ${quietTo} of the hour are left to the other runner; nothing to do`);
} else {
  const recent = await readLog(topicId, 3);
  if (recent[0] && recent[0].t >= msg.t) {
    console.log(`\nalready logged for ${iso(recent[0].t)} as #${recent[0].seq}; nothing to do`);
  } else {
    // Three failed hours in a row means something needs a look; stop spending fees until then.
    const stuck = recent.length === 3 && recent.every((m) => m.x?.err);
    msg.x = stuck ? { arm: recent[0].x!.arm, pos: recent[0].x!.pos, tx: [], fee: 0, note: "paused: the last three hours failed on testnet" } : await trade(msg.at);
    if (!msg.x.err && msg.do === "stay" && msg.x.note === "moved" && msg.x.arm === msg.at) msg.why = recentreWhy(msg.why);
    console.log(`\ntestnet: ${msg.x.err ? `FAILED: ${msg.x.err}` : msg.x.note} -> ${msg.x.arm}${msg.x.pos ? ` (position #${msg.x.pos})` : ""}, ${msg.x.tx.length} transactions, ${msg.x.fee} HBAR in fees`);
    const json = fit(msg);
    const { submitMessage } = await import("../lib/hedera");
    const { seq, txId } = await submitMessage(topicId, json);
    console.log(`logged as #${seq} (${txId}, ${Buffer.byteLength(json)} bytes): ${hashscanTx(txId)}`);
  }
}
