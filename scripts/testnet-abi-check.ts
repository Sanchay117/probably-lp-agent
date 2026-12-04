// Dev check, before spending testnet HBAR: are the function selectors we encode present in SaucerSwap's
// testnet contracts, and does positions() decode sensibly on an existing position?
// Usage: npx tsx scripts/testnet-abi-check.ts
import { MIRROR_TESTNET, SAUCER_TESTNET, npmAbi, routerAbi, poolTick, rangeTicks, mintFeeTinybar, TESTNET_POOLS, ethCall } from "../lib/saucer";

async function bytecode(id: string): Promise<string> {
  const r = await fetch(`${MIRROR_TESTNET}/api/v1/contracts/${id}`, { headers: { accept: "application/json" } });
  return ((await r.json()) as { runtime_bytecode: string }).runtime_bytecode ?? "";
}
for (const [name, id, abi, fns] of [
  ["position manager", SAUCER_TESTNET.npm, npmAbi, ["mint", "decreaseLiquidity", "collect", "burn", "unwrapWHBAR", "refundETH", "multicall", "positions"]],
  ["router", SAUCER_TESTNET.router, routerAbi, ["exactInput", "unwrapWHBAR", "refundETH", "multicall"]],
] as const) {
  const code = await bytecode(id);
  console.log(`${name} ${id}: ${code.length / 2} bytes`);
  for (const fn of fns) {
    const sel = abi.getFunction(fn)!.selector;
    console.log(`  ${fn.padEnd(18)} ${sel} ${code.includes(sel.slice(2)) ? "found" : "MISSING"}`);
  }
}
// An existing position: serial 1 of the LP NFT, if it still exists.
for (const serial of [1, 2, 3]) {
  try {
    const raw = await ethCall(SAUCER_TESTNET.npm, npmAbi.encodeFunctionData("positions", [serial]));
    const words = raw.slice(2).match(/.{64}/g) ?? [];
    console.log(`positions(${serial}) raw, ${words.length} words:`);
    words.forEach((w, i) => console.log(`  ${String(i).padStart(2)} ${w.replace(/^0+(?=.)/, "")}`));
    const p = npmAbi.decodeFunctionResult("positions", raw);
    console.log(`positions(${serial}): token0 ${p.token0} token1 ${p.token1} fee ${p.fee} ticks ${p.tickLower}..${p.tickUpper} liquidity ${p.liquidity}`);
    break;
  } catch (e) {
    console.log(`positions(${serial}): ${(e as Error).message.slice(0, 120)}`);
  }
}
for (const [mainnetId, pool] of Object.entries(TESTNET_POOLS)) {
  const tick = await poolTick(pool.id);
  console.log(`pool ${mainnetId} -> ${pool.name}: tick ${tick}, ±1% ->`, rangeTicks(tick, 0.01, pool.spacing), "±5% ->", rangeTicks(tick, 0.05, pool.spacing));
}
console.log("mint fee", Number(await mintFeeTinybar()) / 1e8, "HBAR");
