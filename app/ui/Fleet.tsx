"use client";
// The agent fleet as ENS has it: every agent a subname, its rule and track record in its text records, and
// the parent's records holding the roster and what evolution did. Fetched from /api/fleet (which reads ENS on
// Sepolia); nothing here is hard-coded but the parent name, which the API takes from its environment.
import { useEffect, useRef, useState } from "react";
import type { Generation } from "@/lib/fleet";
import { useOnView } from "./Motion";

type Agent = {
  name: string;
  label: string;
  context: { rule: string; generation: number; parent: string | null; born: string } | null;
  record: { week: number; moves: number; rank: number; of: number; now: string; asOf: string } | null;
  hedera: string | null;
  hcs: string | null;
};
type FleetData = { parent: string; generation: number; history: Generation[]; agents: Agent[]; mcp?: string | null; error?: string };

const money = (x: number) => `${x < 0 ? "−" : x > 0 ? "+" : ""}$${Math.abs(x).toFixed(2)}`;
const ensApp = (name: string) => `https://sepolia.app.ens.domains/${name}`;
const when = (iso: string) =>
  `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;
function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 2 ? "just now" : m < 120 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function Step({ h }: { h: Generation }) {
  if (h.seeded) return <>planted {h.seeded.join(", ")}.</>;
  if (!h.pruned || !h.best || !h.child) return null;
  return (
    <>
      pruned <b>{h.pruned.label}</b> ({money(h.pruned.edge)}). <b>{h.best.label}</b> ({money(h.best.edge)}) spawned <b>{h.child.label}</b>:{" "}
      {h.child.change}, {money(h.child.edge)}.
    </>
  );
}

export default function Fleet({ labels }: { labels: Record<string, string> }) {
  const [data, setData] = useState<FleetData | null>(null);
  // The agents arrive in rank order, best first, the first time the list comes into view.
  const list = useRef<HTMLOListElement>(null);
  const view = useOnView(list, 0.15, !!data?.agents.length);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/fleet", { cache: "no-store" })
        .then((r) => r.json())
        .then((d: FleetData) => alive && setData(d))
        .catch(() => alive && setData((d) => d ?? { parent: "", generation: 0, history: [], agents: [], error: "unavailable" }));
    load();
    const id = setInterval(load, 300_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  // The whole section waits for ENS: until the fleet is registered there, a headline over an empty list is a
  // dead end, so nothing shows (and the nav hides its link, see globals.css).
  if (!data?.agents.length) return null;
  const agents = [...data.agents].sort((a, b) => (a.record?.rank ?? 99) - (b.record?.rank ?? 99));
  const written = agents.map((a) => a.record?.asOf).filter((x): x is string => !!x).sort().at(-1);
  return (
    <section className="band" id="fleet">
      <div className="wrap">
        <p className="eyebrow">The fleet, on ENS</p>
        <h2>Six rules compete. The weakest goes.</h2>
        <p className="section-lead">
          Each agent is the same learner under a different rule, scored on the last week of live swaps. Each one is a subname of {data.parent},
          and its rule and track record are its ENS records. Every 6 hours the agent prunes the weakest from ENS and registers a variant of the
          strongest with one setting changed. It does this with its own key, under rights the name&apos;s owner gave it in ENS: it can add and
          remove agents and write their records, but it can&apos;t transfer the name, change where it resolves or touch its addresses.
        </p>
        <div className="fleet">
          <p className="k">
            <span className="dot" aria-hidden="true" /> Read from ENS on Sepolia just now: generation {data.generation} of{" "}
            <a href={ensApp(data.parent)} target="_blank" rel="noreferrer">{data.parent}</a>
            {written && <>. Track records written {ago(written)} by the agent&apos;s own key</>}
          </p>
          <ol className="fleet-list" ref={list} data-view={view}>
            {agents.map((a, i) => (
              <li key={a.name} className={a.hedera ? "is-anchor" : ""} style={{ ["--i" as string]: i }}>
                <div className="fl-head">
                  <a className="fl-name" href={ensApp(a.name)} target="_blank" rel="noreferrer">{a.name}</a>
                  {a.record && <span className={`fl-week ${a.record.week > 0 ? "pos" : a.record.week < 0 ? "neg" : ""}`}>{money(a.record.week)}<small> this week</small></span>}
                </div>
                <p className="fl-rule">{a.context?.rule ?? "no agent-context record"}</p>
                <p className="fl-meta">
                  {a.record && <span>#{a.record.rank} of {a.record.of}</span>}
                  {a.record && <span>{a.record.moves} {a.record.moves === 1 ? "move" : "moves"}</span>}
                  {a.record && <span>now: {a.record.now === "out" ? "sitting out" : labels[a.record.now] ?? a.record.now}</span>}
                  {a.context && <span>gen {a.context.generation}{a.context.parent ? `, child of ${a.context.parent.split(".")[0]}` : ""}</span>}
                </p>
                {(a.hedera || a.hcs) && (
                  <p className="fl-meta fl-acts">
                    {a.hedera && <span>trades as <a href={`https://hashscan.io/testnet/account/${a.hedera}`} target="_blank" rel="noreferrer">{a.hedera}</a></span>}
                    {a.hcs && <span>logs to <a href={`https://hashscan.io/testnet/topic/${a.hcs}`} target="_blank" rel="noreferrer">{a.hcs}</a></span>}
                  </p>
                )}
              </li>
            ))}
          </ol>
          {data.history.length > 0 && (
            <div className="fleet-history">
              <p className="k">What evolution did, newest first</p>
              <ol>
                {data.history.map((h) => (
                  <li key={h.g}>
                    <span className="fh-when">Gen {h.g}, {when(h.at)}</span> <Step h={h} />
                  </li>
                ))}
              </ol>
            </div>
          )}
          {data.mcp && (
            <p className="fleet-mcp">
              Other agents can ask the fleet where it sits, replay a rule or read these records over MCP at <code>{data.mcp}</code>, the address in{" "}
              {data.parent}&apos;s <code>agent-endpoint[mcp]</code> record.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
