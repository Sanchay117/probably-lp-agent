// Tries rules from the command line, the same way the site's rule box does.
// Usage: npx tsx scripts/try-rule.ts "Only HBAR/USDC, never tighter than 5%" ["another rule" ...]
import { tryRule } from "../lib/try-rule";

const rules = process.argv.slice(2);
for (const rule of rules.length ? rules : ["Only HBAR/USDC, never tighter than ±5%."]) {
  const t0 = Date.now();
  const r = await tryRule(rule);
  console.log(`\n"${rule}"  (${Date.now() - t0} ms, read by ${r.readBy})`);
  console.log("  understood:", r.understood, r.ignored.length ? `| ignored: ${r.ignored.join("; ")}` : "");
  console.log("  total:", r.total, "vs default", r.baseline, "| moves", r.moves, "|", r.hoursByPool.map((h) => `${h.name} ${h.hours}h`).join(", "));
  console.log("  now:", r.now.action, r.now.to, "|", r.now.reason);
  for (const l of r.log.slice(0, 3)) console.log("  ", new Date(l.t * 1000).toISOString().slice(5, 16), l.action, l.reason.slice(0, 120));
}
