"use client";
// The agent fleet as ENS has it: every agent a subname, its rule and track record in its text records.
// Fetched from /api/fleet (which reads ENS on Sepolia); nothing here is hard-coded but the parent name.
import { useEffect, useState } from "react";

type Agent = {
  name: string;
  label: string;
  context: { rule: string; generation: number; parent: string | null; born: string } | null;
  record: { week: number; moves: number; rank: number; of: number; now: string; asOf: string } | null;
};
type FleetData = { parent: string; generation: number; history: string[]; agents: Agent[]; error?: string };

const money = (x: number) => `${x < 0 ? "−" : "+"}$${Math.abs(x).toFixed(2)}`;
const ensApp = (name: string) => `https://sepolia.app.ens.domains/${name}`;

export default function Fleet({ labels }: { labels: Record<string, string> }) {
  const [data, setData] = useState<FleetData | null>(null);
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

  if (!data) return <p className="fleet-empty">Reading the fleet from ENS…</p>;
  if (!data.agents.length) return <p className="fleet-empty">The fleet isn&apos;t on ENS yet{data.error ? ` (${data.error})` : ""}.</p>;
  const agents = [...data.agents].sort((a, b) => (a.record?.rank ?? 99) - (b.record?.rank ?? 99));
  return (
    <div className="fleet">
      <p className="k">
        <span className="dot" aria-hidden="true" /> Read from ENS on Sepolia just now: generation {data.generation} of{" "}
        <a href={ensApp(data.parent)} target="_blank" rel="noreferrer">{data.parent}</a>
      </p>
      <ol className="fleet-list">
        {agents.map((a) => (
          <li key={a.name} className={a.label === "default" ? "is-anchor" : ""}>
            <div className="fl-head">
              <a className="fl-name" href={ensApp(a.name)} target="_blank" rel="noreferrer">{a.name}</a>
              {a.record && <span className={`fl-week ${a.record.week >= 0 ? "pos" : "neg"}`}>{money(a.record.week)}<small> this week</small></span>}
            </div>
            <p className="fl-rule">{a.context?.rule ?? "no agent-context record"}</p>
            <p className="fl-meta">
              {a.record && <span>#{a.record.rank} of {a.record.of}</span>}
              {a.record && <span>{a.record.moves} moves</span>}
              {a.record && <span>now: {a.record.now === "out" ? "sitting out" : labels[a.record.now] ?? a.record.now}</span>}
              {a.context && <span>gen {a.context.generation}{a.context.parent ? `, child of ${a.context.parent.split(".")[0]}` : ""}</span>}
              {a.label === "default" && <span>trades on testnet, logs to HCS</span>}
            </p>
          </li>
        ))}
      </ol>
      {data.history.length > 0 && (
        <div className="fleet-history">
          <p className="k">What evolution did</p>
          <ul>{data.history.map((h) => <li key={h}>{h}</li>)}</ul>
        </div>
      )}
    </div>
  );
}
