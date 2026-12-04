// An MCP endpoint (Streamable HTTP, plain JSON responses) so other agents can ask Probably three things:
// where its liquidity sits this hour, what a rule would have done over the replay, and how the ENS fleet
// ranks. Each agent's ENS records point here as agent-endpoint[mcp] (ENSIP-26). Read-only: nothing here
// moves money or writes anywhere.
import { connection } from "next/server";
import { DEFAULT_TOPIC, hashscanMessage, hashscanNft, hashscanTx, readLog, txKind } from "@/lib/hcs";
import { tryRule } from "@/lib/try-rule";
import { readFleet } from "@/lib/fleet-read";
import { label } from "@/lib/view";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const TOOLS = [
  {
    name: "where_now",
    title: "Where Probably's liquidity sits now",
    description:
      "Probably's newest hourly decision, from its public Hedera Consensus Service log: which SaucerSwap V2 pool and range its $1,000 of liquidity sits in this hour (or sitting out), how sure it is, why, and the testnet transactions that placed it.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "try_rule",
    title: "Replay a liquidity rule",
    description:
      "Replays the agent under a plain-language rule (for example 'Only ranges of ±10% or wider' or 'Sit out whenever HBAR moves more than 1.5% in an hour') on Nov 19 to Dec 4 2026, using real SaucerSwap V2 mainnet swaps. Returns dollars per $1,000 over holding, moves, where the money sat and what it would do now. Simulated; moves nothing.",
    inputSchema: {
      type: "object",
      properties: { rule: { type: "string", minLength: 3, maxLength: 300, description: "The rule in plain words." } },
      required: ["rule"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: "fleet",
    title: "The agent fleet on ENS",
    description:
      "Every agent in Probably's fleet, read live from ENS on Sepolia: each subname's rule, this week's result over holding, rank, where it would sit now, and what evolution did (which agent was pruned, which was spawned and what changed).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

const money = (x: number) => `${x < 0 ? "-" : "+"}$${Math.abs(x).toFixed(2)}`;
const pct = (p: number) => (p >= 0.995 ? "over 99%" : p < 0.01 ? "under 1%" : `${Math.round(p * 100)}%`);
const hour = (t: number) => new Date(t * 1000).toISOString().slice(0, 16).replace("T", " ") + " UTC";
const moves = (k: number) => `${k} move${k === 1 ? "" : "s"}`;
const stop = (s: string) => s.replace(/\.+$/, "");

async function whereNow(): Promise<string> {
  const topic = process.env.HCS_TOPIC_ID || DEFAULT_TOPIC;
  const [m] = await readLog(topic, 1);
  if (!m) return `No decisions logged yet on topic ${topic}.`;
  const lines = [
    `Decision for ${hour(m.t)}: ${m.at === "out" ? "sitting out" : `${m.do === "move" ? "moving to" : "staying in"} ${label(m.at)}`} (${pct(m.sure)} sure it's the best place).`,
    m.why,
    `Chance of being best: ${m.top.map(([id, p, e]) => `${label(id)} ${pct(p)} (${money(e)}/h per $1,000)`).join("; ")}.`,
  ];
  if (m.x) {
    const txs = m.x.tx.map(txKind).map(([k, id]) => `${k || "tx"} ${hashscanTx(id)}`);
    lines.push(`On SaucerSwap V2 testnet: ${m.x.note ?? m.x.arm}${m.x.pos ? `, position #${m.x.pos} ${hashscanNft(m.x.pos)}` : ""}${txs.length ? `; ${txs.join(", ")}` : ""}${m.x.err ? `; error: ${m.x.err}` : ""}.`);
  }
  lines.push(`Logged on Hedera as message #${m.seq}: ${hashscanMessage(m.ts)}`);
  return lines.join("\n");
}

async function rule(text: string): Promise<string> {
  const r = await tryRule(text);
  return [
    `Read as: ${stop(r.understood)}${r.ignored.length ? ` (couldn't express: ${r.ignored.join("; ")})` : ""}.`,
    `Nov 19 to Dec 4 2026: ${money(r.total)} per $1,000 over holding in ${moves(r.moves)} (the default rule made ${money(r.baseline)}).`,
    `Where the money sat: ${r.hoursByPool.map((p) => `${p.name} ${p.hours} h`).join(", ")}.`,
    `What it would do now: ${r.now.reason}`,
  ].join("\n");
}

async function fleet(): Promise<string> {
  const f = await readFleet();
  if (!f.agents.length) return `The fleet isn't on ENS yet (${f.parent}).`;
  const agents = [...f.agents].sort((a, b) => (a.record?.rank ?? 99) - (b.record?.rank ?? 99));
  return [
    `${f.parent}, generation ${f.generation}, read from ENS on Sepolia:`,
    ...agents.map((a) => `- ${a.name}: ${a.context?.rule ?? "no rule record"}${a.record ? ` | ${money(a.record.week)} this week, #${a.record.rank} of ${a.record.of}, ${moves(a.record.moves)}, now ${a.record.now === "out" ? "sitting out" : label(a.record.now)}` : ""}`),
    ...f.history.slice(0, 3).map((h) => `Gen ${h.g} (${h.at}): ${h.seeded ? `planted ${h.seeded.join(", ")}` : `pruned ${h.pruned?.label}, ${h.best?.label} spawned ${h.child?.label} (${h.child?.change})`}`),
  ].join("\n");
}

// A few calls a minute per caller is plenty for an agent; try_rule may call Claude, so it's capped harder.
const recent = new Map<string, number[]>();
function limited(key: string, max: number) {
  const now = Date.now();
  const times = (recent.get(key) ?? []).filter((t) => now - t < 600_000);
  if (times.length >= max) return true;
  recent.set(key, [...times, now]);
  return false;
}

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

async function handle(msg: Rpc, ip: string) {
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return ok({
        protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "probably", title: "Probably, an LP agent for SaucerSwap V2", version: "1.0.0" },
        instructions: "Read-only. where_now: this hour's decision and its Hedera transactions. try_rule: replay a plain-language rule on real swaps. fleet: the ENS fleet and its track records.",
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
      if (limited(`${ip}:${name}`, name === "try_rule" ? 10 : 60)) return ok({ content: [{ type: "text", text: "Too many calls; try again in a few minutes." }], isError: true });
      try {
        let text: string;
        if (name === "where_now") text = await whereNow();
        else if (name === "fleet") text = await fleet();
        else {
          const r = typeof args.rule === "string" ? args.rule.trim() : "";
          if (r.length < 3 || r.length > 300) return ok({ content: [{ type: "text", text: "Give a rule between 3 and 300 characters." }], isError: true });
          text = await rule(r);
        }
        return ok({ content: [{ type: "text", text }] });
      } catch (err) {
        return ok({ content: [{ type: "text", text: `Failed: ${err instanceof Error ? err.message : "unknown error"}` }], isError: true });
      }
    }
    default:
      return fail(-32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(req: Request) {
  await connection();
  let body: Rpc | Rpc[];
  try {
    body = await req.json();
  } catch {
    return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  }
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const msgs = Array.isArray(body) ? body : [body];
  const replies = (await Promise.all(msgs.map((m) => (m.id === undefined ? null : handle(m, ip))))).filter(Boolean);
  if (!replies.length) return new Response(null, { status: 202 }); // only notifications
  return Response.json(Array.isArray(body) ? replies : replies[0]);
}

// No server-sent stream: every answer comes back on the POST.
export async function GET() {
  return new Response("This MCP endpoint answers POSTed JSON-RPC (Streamable HTTP, JSON responses). Tools: where_now, try_rule, fleet.", { status: 405, headers: { allow: "POST" } });
}
