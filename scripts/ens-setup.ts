// One-off: register the fleet's parent name on Sepolia ENSv2 with its own UserRegistry (each agent is a
// subname in it) and one PermissionedResolver for every record, then let the hourly agent's key update
// track records and nothing else (Enhanced Access Control). Safe to re-run: each step checks what's done.
// Addresses it creates go to generated/ens.json for the scripts; the site finds them through ENS itself.
// Usage: npx tsx --env-file-if-exists=.env scripts/ens-setup.ts [label, default "probably"]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Wallet, formatEther, hexlify, randomBytes, type ContractTransactionResponse } from "ethers";
import { ALL_ROLES, ENS_SEPOLIA, ZERO32, contract, erc20Abi, factoryAbi, provider, proxyFrom, registrarAbi, registryAbi, registrySalt, resolverAbi, resolverSalt, setTextSetter } from "../lib/ens";

const label = process.argv[2] ?? "probably";
const parent = `${label}.eth`;
const STATE = "generated/ens.json";
type State = { parent: string; resolver?: string; registry?: string; fromBlock?: number; secret?: string; committedAt?: number; registered?: boolean; delegated?: string };
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { parent };
if (state.parent !== parent) throw new Error(`${STATE} is for ${state.parent}, not ${parent}`);
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

const rpc = provider();
const owner = new Wallet(process.env.SEPOLIA_PRIVATE_KEY ?? "", rpc);
console.log(`owner ${owner.address}: ${formatEther(await rpc.getBalance(owner.address))} Sepolia ETH`);
const factory = contract(ENS_SEPOLIA.factory, factoryAbi, owner);
const registrar = contract(ENS_SEPOLIA.registrar, registrarAbi, owner);
const usdc = contract(ENS_SEPOLIA.mockUsdc, erc20Abi, owner);

async function send(what: string, tx: Promise<ContractTransactionResponse>) {
  const sent = await tx;
  const r = await sent.wait();
  if (!r || r.status !== 1) throw new Error(`${what} failed: ${sent.hash}`);
  console.log(`${what}: https://sepolia.etherscan.io/tx/${sent.hash} (${r.gasUsed} gas)`);
  return r;
}

// 1. The resolver every agent's records live on.
if (!state.resolver) {
  const init = resolverAbi.encodeFunctionData("initialize", [[{ account: owner.address, roleBitmap: ALL_ROLES }], []]);
  await factory.deployProxy.staticCall(ENS_SEPOLIA.resolverImpl, resolverSalt(owner.address), init);
  const r = await send("deploy resolver", factory.deployProxy(ENS_SEPOLIA.resolverImpl, resolverSalt(owner.address), init));
  state.resolver = proxyFrom(r.logs);
  state.fromBlock = r.blockNumber;
  save();
}
// 2. The registry the agents' subnames live in.
if (!state.registry) {
  const init = registryAbi.encodeFunctionData("initialize", [[{ account: owner.address, roleBitmap: ALL_ROLES }]]);
  await factory.deployProxy.staticCall(ENS_SEPOLIA.userRegistryImpl, registrySalt(parent), init);
  const r = await send("deploy fleet registry", factory.deployProxy(ENS_SEPOLIA.userRegistryImpl, registrySalt(parent), init));
  state.registry = proxyFrom(r.logs);
  save();
}
console.log(`resolver ${state.resolver}, fleet registry ${state.registry}`);

// 3. The parent name, commit then register (paid in Sepolia MockUSDC, which anyone can mint).
if (!state.registered) {
  const duration = 365 * 86400;
  if (!(await registrar.isAvailable(label))) throw new Error(`${parent} is taken`);
  state.secret ??= hexlify(randomBytes(32));
  save();
  const commitment = await registrar.makeCommitment(label, owner.address, state.secret, state.registry, state.resolver, duration, ZERO32);
  if (!state.committedAt) {
    await send("commit", registrar.commit(commitment));
    state.committedAt = Math.floor(Date.now() / 1000);
    save();
  }
  const ready = state.committedAt + Number(await registrar.MIN_COMMITMENT_AGE()) + 10;
  while (Math.floor(Date.now() / 1000) < ready) await new Promise((r) => setTimeout(r, 5000));
  const [base, premium] = await registrar.getRegisterPrice(label, duration, ENS_SEPOLIA.mockUsdc);
  const price = base + premium;
  if ((await usdc.balanceOf(owner.address)) < price) await send("mint MockUSDC", usdc.mint(owner.address, price * 2n));
  await send("approve MockUSDC", usdc.approve(ENS_SEPOLIA.registrar, price));
  await registrar.register.staticCall(label, owner.address, state.secret, state.registry, state.resolver, duration, ENS_SEPOLIA.mockUsdc, ZERO32);
  await send(`register ${parent}`, registrar.register(label, owner.address, state.secret, state.registry, state.resolver, duration, ENS_SEPOLIA.mockUsdc, ZERO32));
  state.registered = true;
  delete state.secret;
  delete state.committedAt;
  save();
}

// 4. Enhanced Access Control: the hourly agent's key may set `probably.record` and nothing else.
const agent = process.env.HEDERA_EVM_ADDRESS;
if (agent && state.delegated !== agent) {
  const resolver = contract(state.resolver!, resolverAbi, owner);
  await send(`let ${agent} set probably.record only`, resolver.grantSetterRoles(setTextSetter("probably.record"), agent));
  state.delegated = agent;
  save();
}
console.log(`done: ${parent}, state in ${STATE}`);
