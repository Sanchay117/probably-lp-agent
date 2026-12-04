// POST {"rule": "..."}: reads a plain-language rule and replays the agent under it on Nov 19 to Dec 4.
// No wallet, no account: the replay is simulated on real mainnet swaps and moves nothing.
import { tryRule, type RuleResult } from "@/lib/try-rule";

const cache = new Map<string, RuleResult>();
const recent = new Map<string, number[]>();
const LIMIT = 20; // rules per IP per 10 minutes

export async function POST(req: Request) {
  let rule = "";
  try {
    const body = (await req.json()) as { rule?: unknown };
    rule = typeof body.rule === "string" ? body.rule.trim() : "";
  } catch {
    return Response.json({ error: 'Send JSON like {"rule": "Only HBAR/USDC, never tighter than 5%"}.' }, { status: 400 });
  }
  if (rule.length < 3 || rule.length > 300) return Response.json({ error: "Write a rule between 3 and 300 characters." }, { status: 400 });

  const key = rule.toLowerCase().replace(/\s+/g, " ");
  const hit = cache.get(key);
  if (hit) return Response.json(hit);

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const now = Date.now();
  const times = (recent.get(ip) ?? []).filter((t) => now - t < 600_000);
  if (times.length >= LIMIT) return Response.json({ error: "That's a lot of rules. Try again in a few minutes." }, { status: 429 });
  recent.set(ip, [...times, now]);

  try {
    const result = await tryRule(rule);
    if (cache.size > 500) cache.delete(cache.keys().next().value!);
    cache.set(key, result);
    return Response.json(result);
  } catch (err) {
    console.error("rule:", err);
    return Response.json({ error: "The replay failed. Try a simpler rule." }, { status: 500 });
  }
}
