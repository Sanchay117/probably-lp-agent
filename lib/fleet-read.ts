// Reads the agent fleet from ENS on Sepolia through the Universal Resolver (viem's chain config), starting
// from the parent name alone: the roster, each agent's rule and track record are text records.
// Used by /api/fleet (the site) and /api/mcp (other agents).
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import type { Generation } from "./fleet";

export const ENS_PARENT = process.env.ENS_PARENT || "probably.eth";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });

export type FleetAgent = {
  name: string;
  label: string;
  context: { rule: string; generation: number; parent: string | null; born: string } | null;
  record: { week: number; moves: number; rank: number; of: number; now: string; asOf: string } | null;
  hedera: string | null;
  hcs: string | null;
};
export type FleetData = { parent: string; generation: number; history: Generation[]; agents: FleetAgent[]; mcp: string | null };

const json = (s: string | null) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};

export async function readFleet(parent = ENS_PARENT): Promise<FleetData> {
  const text = (name: string, key: string) => client.getEnsText({ name: normalize(name), key }).catch(() => null);
  const [list, generation, history, mcp] = await Promise.all([
    text(parent, "probably.fleet"),
    text(parent, "probably.generation"),
    text(parent, "probably.history"),
    text(parent, "agent-endpoint[mcp]"), // ENSIP-26: where other agents can query the fleet (app/api/mcp)
  ]);
  const labels = (list ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12);
  const agents = await Promise.all(
    labels.map(async (label) => {
      const name = `${label}.${parent}`;
      const [context, record, hedera, hcs] = await Promise.all([
        text(name, "agent-context"),
        text(name, "probably.record"),
        text(name, "probably.hedera-account"), // where it trades on Hedera testnet (only the anchor has one)
        text(name, "probably.hcs-topic"), // where it logs every decision
      ]);
      return { name, label, context: json(context), record: json(record), hedera: hedera || null, hcs: hcs || null };
    }),
  );
  return { parent, generation: Number(generation ?? 0), history: json(history) ?? [], agents, mcp: mcp || null };
}
