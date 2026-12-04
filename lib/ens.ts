// The agent fleet on ENSv2 (Sepolia). One parent name; every agent is a subname in the parent's own
// UserRegistry, with its rule, how to reach it (ENSIP-26) and its track record as text records on one
// PermissionedResolver. Writes use the owner key (scripts only); the site reads through the Universal Resolver.
// Addresses: docs.ens.domains/learn/deployments ("Sepolia (ENSv2)"), read Dec 4. Every signature below was
// checked against the deployed bytecode (scripts/ens-check.ts).
import { AbiCoder, Contract, Interface, JsonRpcProvider, Wallet, dnsEncode, id, keccak256, namehash, type Log } from "ethers";

export const SEPOLIA_RPC = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
export const ENS_SEPOLIA = {
  registrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3", // ETHRegistrar
  ethRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4", // the .eth PermissionedRegistry
  factory: "0xda70306c98e97ece36f997a21368e53298572991", // VerifiableFactory
  userRegistryImpl: "0x0822d199699f0a9d378617817a1439663234a126",
  resolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c", // PermissionedResolver
  mockUsdc: "0x240b0316df57887dbbe58b586508b19e633a14aa", // open mint, pays for .eth names on Sepolia
};
// Enhanced Access Control: one nybble per role, admin roles in the top 128 bits; this grants every role.
export const ALL_ROLES = BigInt("0x" + "1".repeat(64));
// Registry roles (tested on a fork of Sepolia: without ROLE_REGISTRAR the agent's register reverts, with it
// it goes through, and it still can't change a name's subregistry).
export const ROLE_REGISTRAR = 1n << 0n;
export const ROLE_UNREGISTER = 1n << 12n;
export const ROLE_SET_RESOLVER = 1n << 24n;
// What the owner lets the agent's own key do (scripts/ens-setup.ts): register and prune subnames in the fleet
// registry, and set these record keys. Not the parent name itself, its resolver, its addresses or `url`.
export const AGENT_KEYS = ["agent-context", "agent-endpoint[web]", "agent-endpoint[mcp]", "description", "probably.record", "probably.fleet", "probably.generation", "probably.history"];
export const ZERO = "0x0000000000000000000000000000000000000000";
export const ZERO32 = "0x" + "0".repeat(64);

export const registrarAbi = new Interface([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "function makeCommitment(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, bytes32 referrer) pure returns (bytes32)",
  "function commit(bytes32 commitment)",
  "function register(string label, address owner, bytes32 secret, address subregistry, address resolver, uint64 duration, address paymentToken, bytes32 referrer) returns (uint256 tokenId)",
  "function MIN_COMMITMENT_AGE() view returns (uint64)",
  "function MIN_REGISTER_DURATION() view returns (uint64)",
]);
export const registryAbi = new Interface([
  "function getSubregistry(string label) view returns (address)",
  "function getResolver(string label) view returns (address)",
  "function setSubregistry(uint256 anyId, address registry)",
  "function setResolver(uint256 anyId, address resolver)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getExpiry(uint256 anyId) view returns (uint64)",
  "function initialize((address account, uint256 roleBitmap)[] grants)",
  "function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256 tokenId)",
  "function unregister(uint256 anyId)",
  "function grantRootRoles(uint256 roleBitmap, address account) returns (bool)",
  "function hasRootRoles(uint256 roleBitmap, address account) view returns (bool)",
  "event LabelRegistered(uint256 indexed tokenId, bytes32 indexed labelHash, string label, address owner, uint64 expiry, address indexed sender)",
  "event LabelUnregistered(uint256 indexed tokenId, address indexed sender)",
]);
export const resolverAbi = new Interface([
  "function initialize((address account, uint256 roleBitmap)[] grants, bytes[] calls)",
  "function setText(bytes name, string key, string value)",
  "function setAddress(bytes name, uint256 coinType, bytes addressBytes)",
  "function multicall(bytes[] calls) returns (bytes[] results)",
  "function grantSetterRoles(bytes setter, address account)",
  "function resolve(bytes name, bytes data) view returns (bytes)",
]);
export const factoryAbi = new Interface([
  "function deployProxy(address implementation, uint256 salt, bytes data) returns (address proxy)",
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);
export const erc20Abi = new Interface([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address owner) view returns (uint256)",
  "function decimals() view returns (uint8)",
]);
const textReadAbi = new Interface(["function text(bytes32 node, string key) view returns (string)"]);

export const provider = () => new JsonRpcProvider(SEPOLIA_RPC, 11155111, { staticNetwork: true });
export const contract = (address: string, abi: Interface, runner: JsonRpcProvider | Wallet) => new Contract(address, abi, runner);
export const dns = (name: string) => dnsEncode(name, 255);

// Salts as the ENS docs derive them, so the same owner and name always get the same proxy address.
export const registrySalt = (parent: string) => BigInt(keccak256(AbiCoder.defaultAbiCoder().encode(["bytes32", "bytes32", "uint256"], [id("UserRegistry"), namehash(parent), 0])));
export const resolverSalt = (owner: string) => BigInt(keccak256(AbiCoder.defaultAbiCoder().encode(["bytes32", "address", "uint256"], [id("OwnedResolver"), owner, 0])));

export function proxyFrom(logs: readonly Log[]): string {
  for (const l of logs) {
    try {
      const p = factoryAbi.parseLog(l);
      if (p?.name === "ProxyDeployed") return p.args.proxyAddress as string;
    } catch {
      // another contract's event
    }
  }
  throw new Error("no ProxyDeployed event in the receipt");
}

// The calldata a setter role is granted for: only the selector and the key count (docs: enhanced access control).
export const setTextSetter = (key: string) => resolverAbi.encodeFunctionData("setText", ["0x", key, ""]);

// Read a text record straight from our resolver (the site reads through the Universal Resolver instead).
export async function readText(resolver: Contract, name: string, key: string): Promise<string> {
  const data = textReadAbi.encodeFunctionData("text", [namehash(name), key]);
  const out = await resolver.resolve(dns(name), data);
  return String(textReadAbi.decodeFunctionResult("text", out)[0]);
}

// The fleet's names as the registry's own events tell it: registered and not since unregistered.
export async function fleetLabels(registry: string, fromBlock: number, rpc = provider()): Promise<{ label: string; tokenId: bigint; block: number }[]> {
  const reg = registryAbi.getEvent("LabelRegistered")!.topicHash;
  const unreg = registryAbi.getEvent("LabelUnregistered")!.topicHash;
  const latest = await rpc.getBlockNumber();
  const logs: Log[] = [];
  for (let from = fromBlock; from <= latest; from += 40_000)
    logs.push(...(await rpc.getLogs({ address: registry, topics: [[reg, unreg]], fromBlock: from, toBlock: Math.min(latest, from + 39_999) })));
  const live = new Map<string, { label: string; tokenId: bigint; block: number }>();
  const byId = new Map<string, string>();
  for (const l of logs) {
    const p = registryAbi.parseLog(l)!;
    if (p.name === "LabelRegistered") {
      live.set(p.args.label, { label: p.args.label, tokenId: p.args.tokenId, block: l.blockNumber });
      byId.set(String(p.args.tokenId), p.args.label);
    } else {
      const label = byId.get(String(p.args.tokenId));
      if (label) live.delete(label);
    }
  }
  return [...live.values()];
}
