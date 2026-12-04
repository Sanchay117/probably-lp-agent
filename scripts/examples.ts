// Runs every example rule once and stores the results, so the chips answer instantly on the site.
// Uses Claude when ANTHROPIC_API_KEY is set, the plain parser otherwise (each result says which).
// With --keep-readings it reuses the readings already in generated/examples.json and only replays them, for
// when the engine or its wording changed but the rules didn't (no API calls, same readings as before).
// Usage: npx tsx --env-file-if-exists=.env scripts/examples.ts [--keep-readings]
import { readFileSync, writeFileSync } from "node:fs";
import { replayPolicy, tryRule, type RuleResult } from "../lib/try-rule";
import { EXAMPLE_RULES } from "../lib/examples";

const keep = process.argv.includes("--keep-readings");
const before: Record<string, RuleResult> = keep ? JSON.parse(readFileSync("generated/examples.json", "utf8")) : {};
const out: Record<string, RuleResult> = {};
for (const rule of EXAMPLE_RULES.flat()) {
  const old = before[rule];
  if (keep && !old) throw new Error(`no stored reading for "${rule}"; run without --keep-readings`);
  const r = keep ? replayPolicy(old.policy, { understood: old.understood, ignored: old.ignored, readBy: old.readBy }) : await tryRule(rule);
  out[rule] = r;
  console.log(`${r.readBy.padEnd(6)} ${String(r.total).padStart(8)}  ${rule}  ->  ${r.understood}${r.ignored.length ? ` (ignored: ${r.ignored.join("; ")})` : ""}`);
}
writeFileSync("generated/examples.json", JSON.stringify(out));
