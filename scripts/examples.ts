// Runs every example rule once and stores the results, so the chips answer instantly on the site.
// Uses Claude when ANTHROPIC_API_KEY is set, the plain parser otherwise (each result says which).
// Usage: npx tsx --env-file-if-exists=.env scripts/examples.ts
import { writeFileSync } from "node:fs";
import { tryRule, type RuleResult } from "../lib/try-rule";
import { EXAMPLE_RULES } from "../lib/examples";

const out: Record<string, RuleResult> = {};
for (const rule of EXAMPLE_RULES.flat()) {
  const r = await tryRule(rule);
  out[rule] = r;
  console.log(`${r.readBy.padEnd(6)} ${String(r.total).padStart(8)}  ${rule}  ->  ${r.understood}${r.ignored.length ? ` (ignored: ${r.ignored.join("; ")})` : ""}`);
}
writeFileSync("generated/examples.json", JSON.stringify(out));
