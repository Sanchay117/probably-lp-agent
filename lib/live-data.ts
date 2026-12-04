// Every pool and range scored hour by hour from Nov 4 to the hour that just started, from live mainnet
// swaps (cached in data/live, seeded from the committed snapshot). Shared by the scripts that need today's
// numbers rather than the published replay.
import { readFileSync } from "node:fs";
import replayJson from "../generated/replay.json";
import { POOLS, POOL_IDS } from "./pool";
import { syncPool } from "./sync";
import { loadSeries, scoreHours } from "./replay";
import { compactHour, toScored, type ReplayFile } from "./data";

export const file = replayJson as unknown as ReplayFile;

export async function liveScored(dir = "data/live", log: (s: string) => void = console.log) {
  const { start } = file.window;
  const end = Math.floor(Date.now() / 1000 / 3600) * 3600;
  for (const id of POOL_IDS) log(`${POOLS[id].name}: ${await syncPool(POOLS[id], start, end, dir)} swaps since Nov 4`);
  const { series } = loadSeries((f) => readFileSync(f, "utf8"), POOL_IDS, dir);
  const full = scoreHours(series, start, end, { costs: file.costs });
  const scored = toScored({ hours: full.hours.map((h) => compactHour(h, full.arms, POOL_IDS)), arms: full.arms, pools: file.pools, next: full.next });
  return { scored, end };
}
