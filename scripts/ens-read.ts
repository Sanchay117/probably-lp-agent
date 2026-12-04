// Reads the fleet the way the site does: through ENS's Universal Resolver (viem), starting from the parent
// name alone. Errors are printed, not swallowed, so a broken record or resolver shows up here first.
// Usage: npx tsx scripts/ens-read.ts [parent, default probably.eth]
import { createPublicClient, http } from "viem";
import { sepolia } from "viem/chains";
import { normalize } from "viem/ens";

const parent = process.argv[2] ?? process.env.ENS_PARENT ?? "probably.eth";
const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com") });
const text = (name: string, key: string) => client.getEnsText({ name: normalize(name), key });

console.log(`${parent} (via the Universal Resolver)`);
for (const key of ["description", "url", "agent-endpoint[web]", "agent-endpoint[mcp]", "probably.generation", "probably.fleet", "probably.history"]) console.log(`  ${key}: ${await text(parent, key)}`);
const labels = ((await text(parent, "probably.fleet")) ?? "").split(",").filter(Boolean);
for (const label of labels) {
  const name = `${label}.${parent}`;
  const [context, record, endpoint, mcp] = await Promise.all([text(name, "agent-context"), text(name, "probably.record"), text(name, "agent-endpoint[web]"), text(name, "agent-endpoint[mcp]")]);
  const rule = context ? (JSON.parse(context) as { rule: string }).rule : "(no agent-context)";
  console.log(`\n${name}\n  rule: ${rule}\n  record: ${record}\n  endpoint: ${endpoint}\n  mcp: ${mcp}`);
}
