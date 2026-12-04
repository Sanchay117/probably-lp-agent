// Runs the hourly agent (scripts/live.ts) at 12 minutes past every hour from your own machine, for when the
// GitHub workflow isn't set up. Both can run: whichever logs an hour first wins, the other sees it and skips.
// Then the ENS fleet step, as the workflow does it: track records every hour, a new generation every 6 hours.
// Usage: npx tsx scripts/run-hourly.ts   (Ctrl+C to stop; output also appended to data/live/hourly.log)
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";

const MINUTE = 12;
const SHOW = /decision for|testnet:|logged as|already logged|FAILED|Error|prune |register |records|generation \d|skipping/;
mkdirSync("data/live", { recursive: true });

function run(script: string, ...args: string[]) {
  const r = spawnSync("npx", ["tsx", "--env-file-if-exists=.env", script, ...args], { encoding: "utf8", timeout: 14 * 60_000 });
  const out = `\n=== ${new Date().toISOString()} ${script} ${args.join(" ")} exit ${r.status}\n${r.stdout ?? ""}${r.stderr ?? ""}`;
  appendFileSync("data/live/hourly.log", out);
  console.log(out.split("\n").filter((l) => l.startsWith("===") || SHOW.test(l)).join("\n"));
  return r.status === 0;
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

for (;;) {
  const now = Date.now();
  const next = Math.ceil((now - MINUTE * 60_000) / 3_600_000) * 3_600_000 + MINUTE * 60_000;
  const wait = next > now ? next - now : next + 3_600_000 - now;
  console.log(`next run ${new Date(now + wait).toISOString()}`);
  await pause(wait);
  // One retry after 3 minutes, for a mirror node or RPC hiccup (it only ever logs an hour once).
  if (!run("scripts/live.ts")) {
    await pause(180_000);
    run("scripts/live.ts");
  }
  if (existsSync("generated/ens.json")) run("scripts/fleet.ts", new Date().getUTCHours() % 6 === 0 ? "evolve" : "records");
}
