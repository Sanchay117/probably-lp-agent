// The decision log on Hedera Consensus Service: one message per hour, decided from the swaps up to the top
// of the hour and written while that hour runs, so the track record can't be edited afterwards. Shared by
// the agent (writes) and the site (reads).
import type { Decision } from "./agent";
import type { Arm } from "./lp";

export type LogMessage = {
  v: 1;
  t: number; // the hour this decision is for (unix seconds, top of the hour)
  do: Decision["action"];
  from: string; // arm held last hour
  at: string; // arm held this hour
  sure: number; // probability that `at` is the best place now (0..1)
  edge: number; // believed hourly edge of `at`, $ per $1,000 versus holding
  // most likely best places: id, probability, believed $/h per $1,000, and how unsure that is (from Dec 5)
  top: [string, number, number, number?][];
  last: number | null; // what the agent's position earned in the hour that just ended, $ per $1,000
  checks: string; // six checks as pass flags, e.g. "110111" (evidence, confident, pays, cooldown, daily, calm)
  hbar: number; // $ per HBAR at the top of the hour
  why: string; // the reason, in plain words
  x?: TestnetExec; // what the agent did on SaucerSwap testnet to hold `at` (missing on dry runs)
};

// The hour's trade on SaucerSwap V2 testnet, placed before the message is written.
export type TestnetExec = {
  arm: string; // the place held on testnet after this hour's transactions ("out": holding HBAR)
  pos: number | null; // its position NFT serial
  tx: ([string, string] | string)[]; // [kind, transaction id] sent this hour, in order (close, unwrap, swap, open); bare ids in message #1
  fee: number; // network fees paid for them, HBAR
  note?: string;
  err?: string; // set when a step failed; `tx` still lists what landed
};

const r3 = (x: number) => Math.round(x * 1000) / 1000;

export function toLogMessage(d: Decision, opts: { hbarUsd: number; lastEdge: number | null }): LogMessage {
  const edgeOf = (id: string) => (id === "out" ? 0 : d.edge[id] ?? 0);
  // Sorted by the chance as shown (whole percent), then by what it earns: a few stray draws out of 4,000
  // shouldn't put a losing range above a winning one when both read "under 1%".
  const shown = (p: number) => Math.round(p * 100);
  const top = Object.entries(d.pBest)
    .sort((a, b) => shown(b[1]) - shown(a[1]) || edgeOf(b[0]) - edgeOf(a[0]))
    .slice(0, 4)
    .map(([id, p]) => [id, r3(p), r3(edgeOf(id)), r3(id === "out" ? 0 : d.se?.[id] ?? 0)] as [string, number, number, number]);
  return {
    v: 1,
    t: d.at,
    do: d.action,
    from: d.from,
    at: d.to,
    sure: r3(d.pBest[d.to] ?? 0),
    edge: d.to === "out" ? 0 : r3(d.edge[d.to] ?? 0),
    top,
    last: opts.lastEdge === null ? null : r3(opts.lastEdge),
    checks: d.checks.map((c) => (c.pass ? "1" : "0")).join(""),
    hbar: Math.round(opts.hbarUsd * 1e6) / 1e6,
    why: d.reason.length > 600 ? d.reason.slice(0, 597) + "..." : d.reason,
  };
}

export const MIRROR_TESTNET = "https://testnet.mirrornode.hedera.com";
// The agent's public decision log (created Dec 4 2026, no admin key) and its testnet account.
export const DEFAULT_TOPIC = "0.0.11729848";
export const AGENT_ACCOUNT = "0.0.11729739";
export const hashscanAccount = (id: string) => `https://hashscan.io/testnet/account/${id}`;
// Transaction ids as the SDK prints them (0.0.1@123.456) or as the mirror node does (0.0.1-123-456).
export const hashscanTx = (txId: string) => `https://hashscan.io/testnet/transaction/${txId.replace("@", "-").replace(/\.(\d+)$/, "-$1")}`;
export const hashscanNft = (serial: number) => `https://hashscan.io/testnet/token/0.0.1310436/${serial}`; // SaucerSwap V2 testnet LP NFT
export const txKind = (t: [string, string] | string): [string, string] => (Array.isArray(t) ? t : ["", t]);
// A "stay" whose testnet position had drifted out of range was re-centred, so its reason shouldn't read as if
// nothing happened. Messages logged before this wording existed are shown the same way.
export const recentreWhy = (why: string) => why.replace(/^Staying in ([^.]+)\./, "Still $1, re-centred: the testnet price had left the old range.");
export const hashscanTopic = (topicId: string) => `https://hashscan.io/testnet/topic/${topicId}`;
// HashScan has no page per topic message (/topic/<id>/message/<n> is a 404). It shows a message as the
// transaction that submitted it, found by its consensus timestamp; its Message tab shows the decision itself.
export const hashscanMessage = (consensusTimestamp: string) => `https://hashscan.io/testnet/transaction/${consensusTimestamp}/message`;

/** A decision as the topic stored it: its sequence number, and its consensus time (seconds, and in full). */
export type LoggedMessage = LogMessage & { seq: number; consensusAt: number; ts: string };

// Reads the newest messages from the public mirror node (no key needed). The mirror node sometimes answers
// 502 for a few seconds (it did at 15:12 UTC on Dec 4), so a failed read is retried with a short backoff.
export async function readLog(topicId: string, limit = 48, mirror = MIRROR_TESTNET, tries = 4): Promise<LoggedMessage[]> {
  let res: Response | null = null;
  for (let i = 0; i < tries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, [1000, 3000, 8000][i - 1] ?? 8000));
    res = await fetch(`${mirror}/api/v1/topics/${topicId}/messages?order=desc&limit=${limit}`, { headers: { accept: "application/json" } }).catch(() => null);
    if (res?.ok) break;
  }
  if (!res?.ok) throw new Error(`mirror node ${res?.status ?? "unreachable"}`);
  const body = (await res.json()) as { messages: { message: string; sequence_number: number; consensus_timestamp: string }[] };
  const out: LoggedMessage[] = [];
  for (const m of body.messages ?? []) {
    try {
      const parsed = JSON.parse(Buffer.from(m.message, "base64").toString("utf8")) as LogMessage;
      if (parsed.v === 1) out.push({ ...parsed, seq: m.sequence_number, consensusAt: Number(m.consensus_timestamp.split(".")[0]), ts: m.consensus_timestamp });
    } catch {
      // not one of ours; skip
    }
  }
  return out;
}

export const armLabel = (arms: Arm[], id: string) => (id === "out" ? "Sit out" : arms.find((a) => a.id === id)?.label ?? id);
