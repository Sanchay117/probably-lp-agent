// What one move costs on Uniswap v3: close the old position (decreaseLiquidity, collect, burn), swap into
// the new mix, open the new range. Measured by doing it on the real mainnet contracts on a local fork of
// Ethereum (anvil, with its public test account), twice, keeping the second round (warm storage, as an
// agent that moves regularly would see). The gas is priced at the median base fee over the replay's test
// window plus the median tip over the last 1,024 blocks, at ETH's price at the fork.
// Usage: anvil --fork-url https://ethereum-rpc.publicnode.com --port 8547    (in another terminal)
//        npx tsx scripts/uniswap-gas.ts                                       (writes data/uniswap-gas.json)
import { readFileSync, writeFileSync } from "node:fs";
import { Contract, JsonRpcProvider, MaxUint256, Wallet, parseEther, type ContractTransactionResponse } from "ethers";
import { UNISWAP, UNI_POOLS, blockAt, ethUsd, rpc } from "../lib/uniswap";
import type { ReplayFile } from "../lib/data";

const fork = new JsonRpcProvider("http://127.0.0.1:8547", 1, { staticNetwork: true });
// Anvil's first default account: a published test key, only ever used on the local fork.
const me = new Wallet("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", fork);
const erc20 = ["function approve(address,uint256) returns (bool)", "function balanceOf(address) view returns (uint256)"];
const weth = new Contract(UNISWAP.weth, ["function deposit() payable", ...erc20], me);
const usdc = new Contract(UNISWAP.usdc, erc20, me);
const router = new Contract(UNISWAP.swapRouter02, ["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256)"], me);
const npm = new Contract(UNISWAP.positionManager, [
  "function mint((address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint256 amount0Desired,uint256 amount1Desired,uint256 amount0Min,uint256 amount1Min,address recipient,uint256 deadline)) payable returns (uint256 tokenId,uint128 liquidity,uint256 amount0,uint256 amount1)",
  "function decreaseLiquidity((uint256 tokenId,uint128 liquidity,uint256 amount0Min,uint256 amount1Min,uint256 deadline)) payable returns (uint256,uint256)",
  "function collect((uint256 tokenId,address recipient,uint128 amount0Max,uint128 amount1Max)) payable returns (uint256,uint256)",
  "function burn(uint256 tokenId) payable",
  "function multicall(bytes[] data) payable returns (bytes[])",
  "event IncreaseLiquidity(uint256 indexed tokenId, uint128 liquidity, uint256 amount0, uint256 amount1)",
], me);
const pool = new Contract(UNI_POOLS[101].contractId, ["function slot0() view returns (uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)"], fork);

async function gas(what: string, tx: Promise<ContractTransactionResponse>) {
  const r = await (await tx).wait();
  if (!r || r.status !== 1) throw new Error(`${what} failed`);
  return r;
}

await gas("wrap", weth.deposit({ value: parseEther("10") }));
for (const [t, spender] of [[weth, UNISWAP.swapRouter02], [weth, UNISWAP.positionManager], [usdc, UNISWAP.positionManager]] as const) await gas("approve", t.approve(spender, MaxUint256));

async function move() {
  const deadline = Math.floor(Date.now() / 1000) + 3600;
  const swap = await gas("swap", router.exactInputSingle({ tokenIn: UNISWAP.weth, tokenOut: UNISWAP.usdc, fee: 500, recipient: me.address, amountIn: parseEther("1"), amountOutMinimum: 0, sqrtPriceLimitX96: 0 }));
  const { tick } = await pool.slot0();
  const w = Math.round(Math.log(1.01) / Math.log(1.0001)); // ±1% in ticks
  const tickLower = Math.floor((Number(tick) - w) / 10) * 10;
  const tickUpper = Math.ceil((Number(tick) + w) / 10) * 10;
  const mint = await gas("mint", npm.mint({ token0: UNISWAP.usdc, token1: UNISWAP.weth, fee: 500, tickLower, tickUpper, amount0Desired: await usdc.balanceOf(me.address), amount1Desired: parseEther("1"), amount0Min: 0, amount1Min: 0, recipient: me.address, deadline }));
  const ev = mint.logs.map((l) => { try { return npm.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "IncreaseLiquidity")!;
  const [tokenId, liquidity] = [ev.args.tokenId as bigint, ev.args.liquidity as bigint];
  const close = await gas("close", npm.multicall([
    npm.interface.encodeFunctionData("decreaseLiquidity", [{ tokenId, liquidity, amount0Min: 0, amount1Min: 0, deadline }]),
    npm.interface.encodeFunctionData("collect", [{ tokenId, recipient: me.address, amount0Max: 2n ** 128n - 1n, amount1Max: 2n ** 128n - 1n }]),
    npm.interface.encodeFunctionData("burn", [tokenId]),
  ]));
  return { swap: Number(swap.gasUsed), mint: Number(mint.gasUsed), close: Number(close.gasUsed) };
}
const first = await move();
const steps = await move();
const gasPerMove = steps.close + steps.swap + steps.mint;
console.log("first round (cold):", first, "\nsecond round (kept):", steps, "=", gasPerMove, "gas a move");

// Gas price: median base fee over the replay's test window (120 blocks, evenly spaced), plus the median tip.
const replay = JSON.parse(readFileSync("generated/replay.json", "utf8")) as ReplayFile;
const [lo, hi] = [await blockAt(replay.window.split), await blockAt(replay.window.end)];
const fees: number[] = [];
for (let i = 0; i < 120; i++) {
  const b = await rpc<{ baseFeePerGas: string }>("eth_getBlockByNumber", [`0x${Math.round(lo + ((hi - lo) * i) / 119).toString(16)}`, false]);
  fees.push(Number.parseInt(b.baseFeePerGas, 16));
}
const history = await rpc<{ reward: string[][] }>("eth_feeHistory", ["0x400", "latest", [50]]);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const baseGwei = median(fees) / 1e9;
const tipGwei = median(history.reward.map((r) => Number.parseInt(r[0], 16))) / 1e9;
const gwei = baseGwei + tipGwei;
const price = ethUsd(Number((await pool.slot0()).sqrtPriceX96) / 2 ** 96);
const usd = (gasPerMove * gwei * 1e-9) * price;
const note = `${gasPerMove.toLocaleString("en-US")} gas (close ${steps.close.toLocaleString("en-US")}, swap ${steps.swap.toLocaleString("en-US")}, open ${steps.mint.toLocaleString("en-US")}) at ${gwei.toFixed(3)} gwei (median base fee ${baseGwei.toFixed(3)} + tip ${tipGwei.toFixed(3)}) and ETH at $${price.toFixed(0)}`;
console.log(`a move costs $${usd.toFixed(2)}: ${note}`);
writeFileSync("data/uniswap-gas.json", JSON.stringify({ measuredAt: new Date().toISOString(), steps, firstRound: first, gasPerMove, baseGwei, tipGwei, gwei, ethUsd: price, usd, note }, null, 2) + "\n");
