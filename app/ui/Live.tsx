"use client";
// The agent's current answer and its decision log. Reads the Hedera topic through /api/log every minute;
// until the topic has entries it shows the replay's latest decision, labelled as the replay.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { hashscanMessage, hashscanNft, hashscanTx, recentreWhy, txKind, type LogMessage, type LoggedMessage, type TestnetExec } from "@/lib/hcs";
import { useOnView, useProgress } from "./Motion";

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
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });
const span = (a: number, b: number) => (day(a) === day(b) ? `${day(a)}, ${clock(a)} to ${clock(b)} UTC` : `${hour(a)} to ${hour(b)}`);

// A re-centre: the decision stayed in the same pool and width, but the testnet price had left the old
// position's range, so the account closed it and opened a new one around the price.
const recentred = (m: LoggedMessage, older?: LoggedMessage) =>
  !!m.x && !m.x.err && m.x.note === "moved" && m.do === "stay" && older?.x?.arm === m.x.arm;

// The chip names what happened that hour: the decision, unless the testnet account did more than "stay".
function act(m: LoggedMessage, older?: LoggedMessage): [label: string, kind: string] {
  if (m.x && !m.x.err && m.x.note === "opened") return ["Opened", "move"];
  if (recentred(m, older)) return ["Re-centred", "move"];
  return [ACTION[m.do] ?? m.do, m.do];
}

// Back-to-back hours where nothing changed (same place, same position, still in range) fold into one row, so
// the hours where it did something stand out. Hours with no message show as a gap: they are never filled in
// afterwards, which is the point of logging while the hour runs. Newest first, like the messages.
const quiet = (m: LoggedMessage) => m.do === "stay" && !!m.x && !m.x.err && m.x.note === "already there";
type Row = { run: LoggedMessage[] } | { gap: [from: number, to: number] };
function rows(msgs: LoggedMessage[]): Row[] {
  const out: Row[] = [];
  let cur: LoggedMessage[] | null = null;
  for (const m of msgs) {
    const newer = cur?.[cur.length - 1]; // the message just before this one in the list, an hour or more later
    const gap = !!newer && newer.t - m.t > 3600;
    if (newer && gap) out.push({ gap: [m.t + 3600, newer.t - 3600] });
    if (cur && newer && !gap && quiet(m) && quiet(newer) && m.at === newer.at && m.x?.pos === newer.x?.pos) cur.push(m);
    else out.push({ run: (cur = [m]) });
  }
  return out;
}

// What the agent did on SaucerSwap testnet this hour, in a few words, with the position linked.
function Placed({ x, recentre, prev }: { x: TestnetExec; recentre?: boolean; prev?: number | null }) {
  const pos = x.pos ? <a href={hashscanNft(x.pos)} target="_blank" rel="noreferrer">position #{x.pos}</a> : null;
  const old = prev ? <a href={hashscanNft(prev)} target="_blank" rel="noreferrer">#{prev}</a> : "the old position";
  if (x.err) return <span className="x-bad">Failed: {x.err}</span>;
  if (x.note === "opened") return <span>Opened {pos}</span>;
  if (x.note === "moved" && recentre) return <span>The testnet price had left the range: closed {old}, opened {pos} around the new price</span>;
  if (x.note === "moved") return <span>Closed {old}, opened {pos}</span>;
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

// The bars fill as the draws are counted, because that's what the percentages are: the share of 4,000 draws
// in which each place came out best. Every bar grows in step with the counter.
const DRAWS = 4000;
export function SureBars({ initial, labels }: { initial: LogMessage; labels: Record<string, string> }) {
  const live = useLive();
  const m = live.messages[0] ?? initial;
  const card = useRef<HTMLDivElement>(null);
  const view = useOnView(card, 0.3);
  const k = useProgress(view, 1600);
  // The numbers count only while it plays; waiting, only the bars are empty and the text stays true.
  const counting = view === "play" && k < 1;
  return (
    <div className="sure-bars" ref={card}>
      <p className="k sb-head">
        <span>How sure it is, for {hour(m.t)}</span>
        <span className="sb-draws">{(counting ? Math.round(k * DRAWS) : DRAWS).toLocaleString("en-US")} draws</span>
      </p>
      <ul>
        {m.top.map(([id, p, e]) => (
          <li key={id} className={id === m.at ? "is-held" : ""}>
            <span className="sb-name">{id === "out" ? "Sit out, hold the tokens" : labels[id] ?? id}<span className="sb-e">{id === "out" ? "$0.00 an hour" : `${money(e ?? 0)} an hour`}</span></span>
            <span className="sb-bar"><span style={{ width: `${Math.max(1.5, p * 100)}%`, transform: k < 1 ? `scaleX(${k})` : undefined }} /></span>
            <span className="sb-p">{counting ? `${Math.min(99, Math.round(p * k * 100))}%` : pct(p)}</span>
          </li>
        ))}
      </ul>
      <p className="sb-note">
        The chance each place is the best one right now, from 4,000 draws of its beliefs, and what it believes each earns per $1,000 over holding.
        Sure means about the average hour, not every hour: single hours still swing, <a href="#how">as How it decides shows</a>.
      </p>
    </div>
  );
}

export function DecisionLog({ replay, labels }: { replay: { t: number; action: string; at: string; why: string }[]; labels: Record<string, string> }) {
  const live = useLive();
  const hasLive = live.messages.length > 0 && live.topicId;
  // A decision that arrives while the page is open slides in at the top, briefly marked: the log is live.
  const [seenTop, setSeenTop] = useState<number | null>(null);
  const top = hasLive ? live.messages[0].seq : null;
  useEffect(() => {
    if (top !== null && seenTop === null) setSeenTop(top);
  }, [top, seenTop]);
  const fresh = (m: LoggedMessage) => (seenTop !== null && m.seq > seenTop ? "is-new" : undefined);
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
          ? rows(live.messages).slice(0, 16).map((row) => {
              if ("gap" in row) {
                const [from, to] = row.gap;
                const n = Math.round((to - from) / 3600) + 1;
                return (
                  <li key={`gap-${from}`} className="log-gap">
                    <p className="log-meta">
                      <span className="chip-act act-gap">Missed</span>
                      <span>{n === 1 ? hour(from) : span(from, to)}</span>
                      <span>{n === 1 ? "1 hour" : `${n} hours`}</span>
                    </p>
                    <p className="log-why">The agent wasn&apos;t running, so nothing was decided or logged. Missed hours are never filled in afterwards.</p>
                  </li>
                );
              }
              const run = row.run;
              const m = run[0];
              const first = run[run.length - 1];
              const older = live.messages[live.messages.indexOf(first) + 1];
              if (run.length > 1) {
                const lasts = run.map((r) => r.last).filter((v): v is number => v !== null);
                return (
                  <li key={m.seq} className={fresh(m)}>
                    <p className="log-meta">
                      <span className="chip-act act-stay">Stayed</span>
                      <span>{span(first.t, m.t)}</span>
                      <span>{labels[m.at] ?? m.at}</span>
                      <span>{run.length} hours in a row</span>
                      {lasts.length > 0 && <span>{money(lasts.reduce((a, b) => a + b, 0))} those hours on mainnet swaps</span>}
                      <span>
                        <a href={hashscanMessage(first.ts)} target="_blank" rel="noreferrer">#{first.seq}</a> to{" "}
                        <a href={hashscanMessage(m.ts)} target="_blank" rel="noreferrer">#{m.seq}</a>, one an hour
                      </span>
                    </p>
                    <p className="log-why">{m.why}</p>
                    <p className="log-x">
                      <span className="x-k">SaucerSwap testnet</span>
                      <span>
                        Kept {m.x?.pos ? <a href={hashscanNft(m.x.pos)} target="_blank" rel="noreferrer">position #{m.x.pos}</a> : "its position"} each hour, still in range, no transactions
                      </span>
                    </p>
                  </li>
                );
              }
              const [label, kind] = act(m, older);
              return (
                <li key={m.seq} className={fresh(m)}>
                  <p className="log-meta">
                    <span className={`chip-act act-${kind}`}>{label}</span>
                    <span>{hour(m.t)}</span>
                    <span>{m.at === "out" ? "Sitting out" : labels[m.at] ?? m.at}</span>
                    {m.last !== null && <span>{money(m.last)} last hour on mainnet swaps</span>}
                    <a href={hashscanMessage(m.ts)} target="_blank" rel="noreferrer">#{m.seq}, logged {hour(m.consensusAt)}</a>
                  </p>
                  <p className="log-why">{recentred(m, older) ? recentreWhy(m.why) : m.why}</p>
                  {m.x && (
                    <p className="log-x">
                      <span className="x-k">SaucerSwap testnet</span>
                      <Placed x={m.x} recentre={recentred(m, older)} prev={older?.x?.pos} />
                      {m.x.tx.map((t) => {
                        const [kind, id] = txKind(t);
                        return <a key={id} className="x-tx" href={hashscanTx(id)} target="_blank" rel="noreferrer">{kind ? `${kind} tx` : "transaction"}</a>;
                      })}
                      {m.x.fee > 0 && <span>{m.x.fee.toFixed(2)} HBAR in fees</span>}
                    </p>
                  )}
                </li>
              );
            })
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
