// GET: the agent fleet, read from ENS on Sepolia through the Universal Resolver (viem's chain config).
// Only the parent name is configured; the roster, each agent's rule and its track record are text records.
import { connection } from "next/server";
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const PARENT = process.env.ENS_PARENT || "probably.eth";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });

const json = (s: string | null) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

export async function GET() {
  await connection();
  const text = (name: string, key: string) => client.getEnsText({ name: normalize(name), key }).catch(() => null);
  try {
    const [list, generation, history] = await Promise.all([text(PARENT, "probably.fleet"), text(PARENT, "probably.generation"), text(PARENT, "probably.history")]);
    const labels = (list ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12);
    const agents = await Promise.all(
      labels.map(async (label) => {
        const name = `${label}.${PARENT}`;
        const [context, record, hedera, hcs] = await Promise.all([
          text(name, "agent-context"),
          text(name, "probably.record"),
          text(name, "probably.hedera-account"), // where it trades on Hedera testnet (only the anchor has one)
          text(name, "probably.hcs-topic"), // where it logs every decision
        ]);
        return { name, label, context: json(context), record: json(record), hedera: hedera || null, hcs: hcs || null };
      }),
    );
    return Response.json(
      { parent: PARENT, generation: Number(generation ?? 0), history: json(history) ?? [], agents },
      { headers: { "cache-control": "public, s-maxage=120, stale-while-revalidate=600" } },
    );
  } catch (err) {
    return Response.json({ parent: PARENT, generation: 0, history: [], agents: [], error: err instanceof Error ? err.message : "ENS unavailable" }, { status: 502 });
  }
}
