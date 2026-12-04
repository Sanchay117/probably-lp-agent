// GET: the agent fleet, read from ENS on Sepolia (lib/fleet-read.ts). Only the parent name is configured;
// the roster, each agent's rule and its track record are text records.
import { connection } from "next/server";
import { ENS_PARENT, readFleet } from "@/lib/fleet-read";

export async function GET() {
  await connection();
  try {
    return Response.json(await readFleet(), { headers: { "cache-control": "public, s-maxage=120, stale-while-revalidate=600" } });
  } catch (err) {
    return Response.json({ parent: ENS_PARENT, generation: 0, history: [], agents: [], mcp: null, error: err instanceof Error ? err.message : "ENS unavailable" }, { status: 502 });
  }
}
