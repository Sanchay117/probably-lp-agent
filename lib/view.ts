// What the page shows, derived from generated/replay.json on the server.
import replayJson from "../generated/replay.json";
import sweepJson from "../data/sweep.json";
import { round, type ReplayFile } from "./data";
import { toLogMessage, type LogMessage } from "./hcs";

export const file = replayJson as unknown as ReplayFile;
export const label = (id: string) => (id === "out" ? "Sit out" : file.arms.find((a) => a.id === id)?.label ?? id);

export type Series = { id: string; label: string; color: string; values: number[]; hero?: boolean; faint?: boolean };

export const COLORS = { agent: "#00897B", sauce: "#5146E0", usdc: "#D9480F" };

// Cumulative $ per $1,000 over holding, from the split, one point per hour end (first point is the start, 0).
export function chartData(): { t: number[]; series: Series[] } {
  const split = file.window.split;
  const test = file.hours.filter((h) => h.t >= split);
  const cumArm = (id: string) => {
    const i = file.arms.findIndex((a) => a.id === id);
    let c = 0;
    return [0, ...test.map((h) => round((c += h.e[i]), 2))];
  };
  let c = 0;
  const agent = [0, ...file.agent.rows.map((r) => round((c += r.edge), 2))];
  return {
    t: [split, ...test.map((h) => h.t + 3600)],
    series: [
      { id: "agent", label: "Probably", color: COLORS.agent, values: agent, hero: true },
      { id: "2:w1", label: "SAUCE/HBAR ±1%", color: COLORS.sauce, values: cumArm("2:w1") },
      { id: "9:w20", label: "HBAR/USDC ±20%", color: COLORS.usdc, values: cumArm("9:w20") },
      { id: "9:w5", label: "HBAR/USDC ±5%", color: COLORS.usdc, values: cumArm("9:w5"), faint: true },
    ],
  };
}

export function facts() {
  const rows = file.agent.rows;
  const hoursIn = (pred: (arm: string) => boolean) => rows.filter((r) => pred(r.arm)).length;
  const usdc = file.arms.filter((a) => a.poolId === 9).map((a) => file.totals[a.id].edge);
  const fixed = file.worth.fixed;
  const lastW = (k: string) => fixed[k][fixed[k].length - 1];
  // Why the picked setting lands on the top test number: many settings make the same moves on those days.
  const settings = sweepJson.all as { train: number; test: number }[];
  const r2 = (x: number) => round(x, 2);
  // "Over 99% sure" is about the average hour, so show how much single hours in its main place still swing.
  const held = rows.filter((r) => r.arm === "2:w1").map((r) => r.edge);
  return {
    total: file.agent.total,
    moves: file.agent.moves,
    hoursSauce1: hoursIn((a) => a === "2:w1"),
    hoursOut: hoursIn((a) => a === "out"),
    hours: rows.length,
    sweep: file.sweep,
    sweepTies: {
      atMax: settings.filter((s) => r2(s.test) === file.sweep.testMax).length,
      tiedTrain: settings.filter((s) => r2(s.train) === file.sweep.train).length,
      tiedTrainAtMax: settings.filter((s) => r2(s.train) === file.sweep.train).every((s) => r2(s.test) === file.sweep.testMax),
    },
    hourly: { hours: held.length, min: Math.min(...held), max: Math.max(...held), below: held.filter((e) => e < 0).length },
    best: { id: "2:w1", total: file.totals["2:w1"].edge },
    usdcRange: { best: Math.max(...usdc), worst: Math.min(...usdc) },
    usdcMaxFees: Math.max(...file.arms.filter((a) => a.poolId === 9).map((a) => file.totals[a.id].fees)),
    hold: file.worth.hold[file.worth.hold.length - 1],
    setAndForget: { w1: lastW("w1"), w20: lastW("w20") },
    swaps: file.pools.reduce((a, p) => a + p.swaps, 0),
    pools: file.pools,
  };
}

// Where each range's money came from over the test window.
export function breakdown() {
  const ids = ["2:w1", "2:w5", "3:w1", "9:w20", "9:w5", "9:w1"];
  return ids.map((id) => ({ id, label: label(id), ...file.totals[id] }));
}

// The latest decision in the replay, in the same shape as a live log message.
export function replayNow(): LogMessage {
  const rows = file.agent.rows;
  const last = rows[rows.length - 1];
  const hbar = file.next.hbarUsd;
  return toLogMessage(file.agent.next, { hbarUsd: hbar, lastEdge: last ? last.edge : null });
}

// The replay's moves and exits, newest first, as log entries (shown until the live log has entries).
export function replayLog() {
  return file.agent.rows.filter((r) => r.action !== "stay").reverse().map((r) => ({ t: r.t, action: r.action, at: r.arm, why: r.reason ?? "" }));
}

export const fmtUsd = (x: number, d = 2) => (Math.abs(x) < 0.5 * 10 ** -d ? `$${(0).toFixed(d)}` : `${x < 0 ? "−" : "+"}$${Math.abs(x).toFixed(d)}`);
export const fmtDate = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
export const fmtHour = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";
