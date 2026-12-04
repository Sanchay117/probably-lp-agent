// GET: the agent's newest decisions, read from its Hedera Consensus Service topic via the public mirror node.
import { connection } from "next/server";
import { readLog } from "@/lib/hcs";

export async function GET() {
  await connection();
  const topicId = process.env.HCS_TOPIC_ID || null;
  if (!topicId) return Response.json({ topicId: null, messages: [] });
  try {
    const messages = await readLog(topicId, 48);
    return Response.json({ topicId, messages }, { headers: { "cache-control": "public, s-maxage=30, stale-while-revalidate=60" } });
  } catch (err) {
    return Response.json({ topicId, messages: [], error: err instanceof Error ? err.message : "mirror node unavailable" }, { status: 502 });
  }
}
