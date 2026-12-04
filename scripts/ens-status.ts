// Read-only: the ENS key's Sepolia balance, which parent names are free, and what one costs.
// Usage: npx tsx --env-file-if-exists=.env scripts/ens-status.ts [label ...]
import { formatEther, formatUnits } from "ethers";
import { ENS_SEPOLIA, contract, erc20Abi, provider, registrarAbi } from "../lib/ens";

const rpc = provider();
const me = process.env.SEPOLIA_ADDRESS;
if (me) console.log(`${me}: ${formatEther(await rpc.getBalance(me))} Sepolia ETH`);
const registrar = contract(ENS_SEPOLIA.registrar, registrarAbi, rpc);
const usdc = contract(ENS_SEPOLIA.mockUsdc, erc20Abi, rpc);
const dec = Number(await usdc.decimals());
console.log(`commitment age ${await registrar.MIN_COMMITMENT_AGE()} s, shortest registration ${Number(await registrar.MIN_REGISTER_DURATION()) / 86400} days, MockUSDC ${dec} decimals`);
const labels = process.argv.slice(2);
for (const label of labels.length ? labels : ["probably", "probablylp", "probably-lp", "probably-agents"]) {
  const free = await registrar.isAvailable(label);
  const [base, premium] = await registrar.getRegisterPrice(label, 365 * 86400, ENS_SEPOLIA.mockUsdc);
  console.log(`${label}.eth: ${free ? "available" : "taken"}, 1 year ${formatUnits(base + premium, dec)} MockUSDC`);
}
