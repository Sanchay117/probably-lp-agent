// Dev check, before spending Sepolia ETH: are the ENSv2 function signatures we encode present in the
// deployed Sepolia contracts (addresses from docs.ens.domains/learn/deployments, read Dec 4)?
// Usage: npx tsx scripts/ens-check.ts
import { JsonRpcProvider, id } from "ethers";

const rpc = new JsonRpcProvider(process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com");
const CONTRACTS: Record<string, [string, string[]]> = {
  "ETHRegistrar": ["0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3", [
    "isAvailable(string)", "getRegisterPrice(string,uint64,address)", "makeCommitment(string,address,bytes32,address,address,uint64,bytes32)",
    "commit(bytes32)", "register(string,address,bytes32,address,address,uint64,address,bytes32)", "MIN_COMMITMENT_AGE()", "MIN_REGISTER_DURATION()",
    "commitmentAt(bytes32)", "rentPriceOracle()", "REGISTRY()",
  ]],
  "ETHRegistry": ["0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4", [
    "getSubregistry(string)", "getResolver(string)", "setSubregistry(uint256,address)", "setResolver(uint256,address)",
    "ownerOf(uint256)", "getExpiry(uint256)", "getNameData(string)", "getState(uint256)", "getTokenId(uint256)",
  ]],
  "VerifiableFactory": ["0xda70306c98e97ece36f997a21368e53298572991", ["deployProxy(address,uint256,bytes)"]],
  "UserRegistryImpl": ["0x0822d199699f0a9d378617817a1439663234a126", [
    "initialize((address,uint256)[])", "register(string,address,address,address,uint256,uint64)", "unregister(uint256)",
    "setSubregistry(uint256,address)", "setResolver(uint256,address)", "getSubregistry(string)", "getResolver(string)",
    "grantRoles(uint256,uint256,address)", "grantRootRoles(uint256,address)", "ownerOf(uint256)", "getExpiry(uint256)", "renew(uint256,uint64)",
  ]],
  "PermissionedResolverImpl": ["0x115eb53f0c60696633855f90b138178fb40b2b2c", [
    "initialize((address,uint256)[],bytes[])", "setText(bytes,string,string)", "setAddress(bytes,uint256,bytes)", "multicall(bytes[])",
    "grantSetterRoles(bytes,address)", "grantRootRoles(uint256,address)", "revokeRoles(uint256,uint256,address)", "resolve(bytes,bytes)",
    "text(bytes32,string)", "setText(bytes32,string,string)",
  ]],
  "MockUSDC": ["0x240b0316df57887dbbe58b586508b19e633a14aa", ["mint(address,uint256)", "approve(address,uint256)", "decimals()", "balanceOf(address)"]],
};

for (const [name, [address, sigs]] of Object.entries(CONTRACTS)) {
  const code = await rpc.getCode(address);
  console.log(`${name} ${address}: ${(code.length - 2) / 2} bytes`);
  for (const sig of sigs) {
    const sel = id(sig).slice(2, 10);
    console.log(`  ${code.includes(sel) ? "found  " : "MISSING"} ${sel} ${sig}`);
  }
}
