// Runs the hourly agent (scripts/live.ts) at 12 minutes past every hour from your own machine, for when the
// GitHub workflow isn't set up. Both can run: whichever logs an hour first wins, the other sees it and skips.
// Usage: npx tsx scripts/run-hourly.ts   (Ctrl+C to stop; output also appended to data/live/hourly.log)
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";

const MINUTE = 12;
mkdirSync("data/live", { recursive: true });
for (;;) {
  const now = Date.now();
  const next = Math.ceil((now - MINUTE * 60_000) / 3_600_000) * 3_600_000 + MINUTE * 60_000;
  const wait = next > now ? next - now : next + 3_600_000 - now;
  console.log(`next run ${new Date(now + wait).toISOString()}`);
  await new Promise((r) => setTimeout(r, wait));
  const run = spawnSync("npx", ["tsx", "--env-file-if-exists=.env", "scripts/live.ts"], { encoding: "utf8", timeout: 14 * 60_000 });
  const out = `\n=== ${new Date().toISOString()} exit ${run.status}\n${run.stdout ?? ""}${run.stderr ?? ""}`;
  appendFileSync("data/live/hourly.log", out);
  console.log(out.split("\n").filter((l) => /decision for|testnet:|logged as|already logged|FAILED|Error/.test(l)).join("\n"));
}
