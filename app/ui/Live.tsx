"use client";
// The agent's current answer and its decision log. Reads the Hedera topic through /api/log every minute;
// until the topic has entries it shows the replay's latest decision, labelled as the replay.
import { useEffect, useSyncExternalStore } from "react";
import { hashscanMessage, hashscanNft, hashscanTx, txKind, type LogMessage, type LoggedMessage, type TestnetExec } from "@/lib/hcs";

type LiveState = { topicId: string | null; messages: LoggedMessage[]; loaded: boolean };
let state: LiveState = { topicId: null, messages: [], loaded: false };
const subs = new Set<() => void>();
let started = false;
async function poll() {
  try {
    const r = await fetch("/api/log", { cache: "no-store" });
    const body = await r.json();
    state = { topicId: body.topicId ?? null, messages: body.messages ?? [], loaded: true };
  } catch {
    state = { ...state, loaded: true };
  }
  subs.forEach((f) => f());
}
export function useLive(): LiveState {
  useEffect(() => {
    if (started) return;
    started = true;
    poll();
    const id = setInterval(poll, 60_000);
    return () => { clearInterval(id); started = false; };
  }, []);
  return useSyncExternalStore((f) => (subs.add(f), () => subs.delete(f)), () => state, () => state);
}

export const pct = (p: number) => (p >= 0.995 ? "over 99%" : p < 0.005 ? "under 1%" : `${Math.round(p * 100)}%`);
export const money = (x: number) => `${x < 0 ? "−" : "+"}$${Math.abs(x) >= 0.01 ? Math.abs(x).toFixed(2) : Math.abs(x).toFixed(3)}`;
const hour = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";
const ACTION: Record<string, string> = { stay: "Stayed", move: "Moved", sit_out: "Sat out" };

// What the agent did on SaucerSwap testnet this hour, in a few words, with the position linked.
function Placed({ x }: { x: TestnetExec }) {
  const pos = x.pos ? <a href={hashscanNft(x.pos)} target="_blank" rel="noreferrer">position #{x.pos}</a> : null;
  if (x.err) return <span className="x-bad">Failed: {x.err}</span>;
  if (x.note === "opened") return <span>Opened {pos}</span>;
  if (x.note === "moved") return <span>Closed the old position, opened {pos}</span>;
  if (x.note === "already there") return <span>Kept {pos}, still in range</span>;
  if (x.arm === "out") return <span>{x.tx.length ? "Closed its position, holding HBAR" : "Holding HBAR"}{x.note && x.note !== "sitting out" ? ` (${x.note})` : ""}</span>;
  return <span>{x.note}</span>;
}

export function Now({ initial, labels }: { initial: LogMessage; labels: Record<string, string> }) {
  const live = useLive();
  const latest = live.messages[0];
  const m: LogMessage = latest ?? initial;
  const name = m.at === "out" ? "nowhere. It sits out" : labels[m.at] ?? m.at;
  return (
    <>
      <h1 className="h1">
        <span className="q">Where should $1,000 of liquidity sit this hour?</span>
        <span className="accent">Probably {name}.</span>
      </h1>
      {/* Two rows: how sure and how much, then where it's recorded and held. */}
      <p className="sure">
        <span className="sure-row">
          <span>{pct(m.sure)} sure it&apos;s the best place</span>
          {m.at !== "out" && <span>about {money(m.edge)} an hour over holding</span>}
        </span>
        <span className="sure-row">
          <span>
            {latest && live.topicId ? (
              <a href={hashscanMessage(latest.ts)} target="_blank" rel="noreferrer">decided for {hour(m.t)}, logged on Hedera</a>
            ) : (
              <>replay, decided for {hour(m.t)}</>
            )}
          </span>
          {latest?.x?.pos && !latest.x.err && (
            <span>
              <a href={hashscanNft(latest.x.pos)} target="_blank" rel="noreferrer">held on SaucerSwap testnet as position #{latest.x.pos}</a>
            </span>
          )}
        </span>
      </p>
    </>
  );
}

export function SureBars({ initial, labels }: { initial: LogMessage; labels: Record<string, string> }) {
  const live = useLive();
  const m = live.messages[0] ?? initial;
  return (
    <div className="sure-bars">
      <p className="k">How sure it is, for {hour(m.t)}</p>
      <ul>
        {m.top.map(([id, p, e]) => (
          <li key={id} className={id === m.at ? "is-held" : ""}>
            <span className="sb-name">{id === "out" ? "Sit out, hold the tokens" : labels[id] ?? id}<span className="sb-e">{id === "out" ? "$0.00 an hour" : `${money(e ?? 0)} an hour`}</span></span>
            <span className="sb-bar"><span style={{ width: `${Math.max(1.5, p * 100)}%` }} /></span>
            <span className="sb-p">{pct(p)}</span>
          </li>
        ))}
      </ul>
      <p className="sb-note">The chance each place is the best one right now, from 4,000 draws of its beliefs, and what it believes each earns per $1,000 over holding.</p>
    </div>
  );
}

export function DecisionLog({ replay, labels }: { replay: { t: number; action: string; at: string; why: string }[]; labels: Record<string, string> }) {
  const live = useLive();
  const hasLive = live.messages.length > 0 && live.topicId;
  return (
    <div className="log">
      <div className="log-head">
        {hasLive ? (
          <p className="k"><span className="dot" aria-hidden="true" /> Live: topic <a href={`https://hashscan.io/testnet/topic/${live.topicId}`} target="_blank" rel="noreferrer">{live.topicId}</a> on Hedera testnet, newest first</p>
        ) : (
          <p className="k">Replay, Nov 19 to Dec 4: every move and exit, newest first</p>
        )}
      </div>
      <ol>
        {hasLive
          ? live.messages.slice(0, 24).map((m) => (
              <li key={m.seq}>
                <p className="log-meta">
                  <span className={`chip-act act-${m.do}`}>{ACTION[m.do]}</span>
                  <span>{hour(m.t)}</span>
                  <span>{m.at === "out" ? "Sitting out" : labels[m.at] ?? m.at}</span>
                  {m.last !== null && <span>last hour {money(m.last)}</span>}
                  <a href={hashscanMessage(m.ts)} target="_blank" rel="noreferrer">#{m.seq}, logged {hour(m.consensusAt)}</a>
                </p>
                <p className="log-why">{m.why}</p>
                {m.x && (
                  <p className="log-x">
                    <span className="x-k">SaucerSwap testnet</span>
                    <Placed x={m.x} />
                    {m.x.tx.map((t) => {
                      const [kind, id] = txKind(t);
                      return <a key={id} href={hashscanTx(id)} target="_blank" rel="noreferrer">{kind ? `${kind} tx` : "transaction"}</a>;
                    })}
                    {m.x.fee > 0 && <span>{m.x.fee.toFixed(2)} HBAR in fees</span>}
                  </p>
                )}
              </li>
            ))
          : replay.map((r) => (
              <li key={r.t}>
                <p className="log-meta">
                  <span className={`chip-act act-${r.action}`}>{ACTION[r.action] ?? r.action}</span>
                  <span>{hour(r.t)}</span>
                  <span>{r.at === "out" ? "Sitting out" : labels[r.at] ?? r.at}</span>
                </p>
                <p className="log-why">{r.why}</p>
              </li>
            ))}
      </ol>
    </div>
  );
}
