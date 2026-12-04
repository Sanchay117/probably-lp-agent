// The agent's on-chain identity: an ERC-8004 entry in the Identity Registry on Hedera testnet
// (0x8004A818BFB912233c491871b3d84c89A494BD9e, the registry's address on every testnet). The agent's own account
// registers and owns it. Its agentURI points at public/agent-registration.json (in the repo now, and served by the
// site once deployed), and two metadata keys name its Hedera account and its HCS decision log.
//
//   npx tsx --env-file-if-exists=.env scripts/identity.ts file       writes public/agent-registration.json
//   npx tsx --env-file-if-exists=.env scripts/identity.ts            dry run: estimates gas, sends nothing
//   npx tsx --env-file-if-exists=.env scripts/identity.ts register   registers once (push the file first), then
//                                                                    writes generated/identity.json and the file's id
//   npx tsx --env-file-if-exists=.env scripts/identity.ts uri        after deploying (SITE_URL set): point the
//                                                                    agentURI at the site's copy of the file
//
// Registering mints a public identity for the agent, so it runs only when asked for by name.
import { readFileSync, writeFileSync } from "node:fs";
import { AbiCoder, Interface, JsonRpcProvider } from "ethers";
import { ContractExecuteTransaction, ContractId, Hbar } from "@hiero-ledger/sdk";
import { operator } from "../lib/hedera";
import { AGENT_ACCOUNT, DEFAULT_TOPIC } from "../lib/hcs";
import { txPath } from "../lib/saucer";

const REGISTRY = "0x8004A818BFB912233c491871b3d84c89A494BD9e";
const CHAIN = 296; // Hedera testnet
const RPC = "https://testnet.hashio.io/api";
const MIRROR = "https://testnet.mirrornode.hedera.com";
const REPO = "https://github.com/Sanchay117/probably-lp-agent";
const RAW = "https://raw.githubusercontent.com/Sanchay117/probably-lp-agent/main";
const SITE = process.env.SITE_URL?.replace(/\/+$/, "") || null;
const FILE = "public/agent-registration.json";
const OUT = "generated/identity.json";

const abi = new Interface([
  "function register(string agentURI, (string metadataKey, bytes metadataValue)[] metadata) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

type Saved = { agentId: number | null; registry?: string; chainId?: number; uri?: string; txs?: string[] };
const saved: Saved = (() => {
  try {
    return JSON.parse(readFileSync(OUT, "utf8"));
  } catch {
    return { agentId: null };
  }
})();

function writeFile(agentId: number | null) {
  const file = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Probably",
    description:
      "An LP agent for SaucerSwap V2 on Hedera. Every hour it scores 15 pools and ranges on every real mainnet swap, " +
      "holds the place it is surest of on SaucerSwap V2 testnet, and writes each decision, with its odds, checks, reason " +
      `and transactions, to Hedera topic ${DEFAULT_TOPIC} while the hour is still running.`,
    image: SITE ? `${SITE}/opengraph-image.png` : `${RAW}/app/opengraph-image.png`,
    services: [
      { name: "web", endpoint: SITE ?? REPO },
      ...(SITE ? [{ name: "MCP", endpoint: `${SITE}/api/mcp`, version: "2025-06-18" }] : []),
      ...(process.env.ENS_LIVE ? [{ name: "ENS", endpoint: process.env.ENS_PARENT || "probably.eth", version: "v1" }] : []),
    ],
    x402Support: false,
    active: true,
    registrations: agentId === null ? [] : [{ agentId, agentRegistry: `eip155:${CHAIN}:${REGISTRY}` }],
    supportedTrust: [],
  };
  writeFileSync(FILE, JSON.stringify(file, null, 2) + "\n");
  console.log(`wrote ${FILE}${agentId === null ? "" : ` (agent #${agentId})`}`);
}

const metadata = [
  ["hedera-account", AGENT_ACCOUNT],
  ["hcs-topic", DEFAULT_TOPIC],
].map(([k, v]) => [k, "0x" + Buffer.from(v).toString("hex")]);
const firstUri = `${RAW}/${FILE}`;

async function contractId(): Promise<string> {
  const r = await fetch(`${MIRROR}/api/v1/contracts/${REGISTRY}`);
  if (!r.ok) throw new Error(`mirror node: no contract at ${REGISTRY} (${r.status})`);
  return ((await r.json()) as { contract_id: string }).contract_id;
}

async function send(data: string, gas: number, what: string) {
  const { client } = await operator();
  const tx = await new ContractExecuteTransaction()
    .setContractId(ContractId.fromString(await contractId()))
    .setGas(gas)
    .setPayableAmount(new Hbar(0))
    .setFunctionParameters(Buffer.from(data.slice(2), "hex"))
    .execute(client);
  const record = await tx.getRecord(client);
  client.close();
  const txId = tx.transactionId.toString();
  console.log(`${what}: https://hashscan.io/testnet/transaction/${txPath(txId)} (${(record.transactionFee.toTinybars().toNumber() / 1e8).toFixed(3)} HBAR)`);
  return { txId, logs: record.contractFunctionResult?.logs ?? [] };
}

const cmd = process.argv[2] ?? "dry-run";
const provider = new JsonRpcProvider(RPC, CHAIN, { staticNetwork: true });

if (cmd === "file") {
  writeFile(saved.agentId);
} else if (cmd === "dry-run") {
  const { client, key } = await operator();
  client.close();
  const from = `0x${key.publicKey.toEvmAddress()}`;
  console.log(`estimating register("${firstUri}") from ${from}...`);
  const gas = await provider.estimateGas({ from, to: REGISTRY, data: abi.encodeFunctionData("register", [firstUri, metadata]) });
  const live = await fetch(firstUri, { signal: AbortSignal.timeout(10_000) }).then((r) => r.ok, () => false);
  console.log(`about ${gas} gas. File reachable: ${live}. Already registered: ${saved.agentId ?? "no"}. Nothing sent.`);
} else if (cmd === "register") {
  if (saved.agentId !== null) throw new Error(`already registered as agent #${saved.agentId}; use "uri" to update it`);
  if (!(await fetch(firstUri).then((r) => r.ok, () => false))) throw new Error(`${firstUri} isn't reachable yet: commit and push ${FILE} first`);
  const reg = await send(abi.encodeFunctionData("register", [firstUri, metadata]), 400_000, "register");
  const topic = abi.getEvent("Registered")!.topicHash;
  const log = reg.logs.find((l) => "0x" + Buffer.from(l.topics[0]).toString("hex") === topic);
  if (!log) throw new Error(`no Registered event in ${reg.txId}`);
  const agentId = Number(AbiCoder.defaultAbiCoder().decode(["uint256"], log.topics[1])[0]);
  const owner = abi.decodeFunctionResult("ownerOf", await provider.call({ to: REGISTRY, data: abi.encodeFunctionData("ownerOf", [agentId]) }))[0];
  writeFileSync(OUT, JSON.stringify({ agentId, registry: REGISTRY, chainId: CHAIN, uri: firstUri, txs: [reg.txId] }, null, 2) + "\n");
  writeFile(agentId); // the file names its own registration, which needs the id just given
  console.log(`agent #${agentId}, owned by ${owner}. Wrote ${OUT}. Commit and push both files.`);
} else if (cmd === "uri") {
  if (saved.agentId === null) throw new Error("not registered yet");
  if (!SITE) throw new Error("set SITE_URL to the deployed site first");
  writeFile(saved.agentId);
  const uri = `${SITE}/agent-registration.json`;
  const r = await send(abi.encodeFunctionData("setAgentURI", [saved.agentId, uri]), 300_000, "setAgentURI");
  writeFileSync(OUT, JSON.stringify({ ...saved, uri, txs: [...(saved.txs ?? []), r.txId] }, null, 2) + "\n");
} else {
  throw new Error(`unknown command "${cmd}" (file, dry-run, register, uri)`);
}
