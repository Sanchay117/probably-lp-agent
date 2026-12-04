// Hands-on control of the agent's SaucerSwap V2 testnet position, for testing and for the demo. The hourly
// loop (scripts/live.ts) calls the same placeOnTestnet on its own.
// Usage:
//   npx tsx --env-file-if-exists=.env scripts/testnet.ts status
//   npx tsx --env-file-if-exists=.env scripts/testnet.ts setup
//   npx tsx --env-file-if-exists=.env scripts/testnet.ts place <place, e.g. 2:w1, 9:w5 or out> [size in HBAR, default 20]
import { operator } from "../lib/hedera";
import { SAUCER_TESTNET, TESTNET_POOLS, hbarBalance, heldPositions, placeOnTestnet, poolTick, setup, tokenBalance, txPath, type Exec } from "../lib/saucer";

const [cmd = "status", arm, size] = process.argv.slice(2);
const { client, key, accountId } = await operator();
const me = `0x${key.publicKey.toEvmAddress()}`;
const show = (txs: Exec[]) => {
  for (const t of txs) console.log(`  ${t.what}: ${t.fee.toFixed(4)} HBAR${t.gas ? `, ${t.gas} gas` : ""}\n    https://hashscan.io/testnet/transaction/${txPath(t.txId)}`);
  if (txs.length) console.log(`  network fees in all: ${txs.reduce((s, t) => s + t.fee, 0).toFixed(4)} HBAR`);
};
try {
  if (cmd === "setup") show(await setup(client, accountId));
  else if (cmd === "place") {
    if (!arm) throw new Error("say where, e.g. place 2:w1");
    const r = await placeOnTestnet(client, accountId, me, arm, { sizeHbar: Number(size ?? 20), reserveHbar: 10 });
    console.log(`${r.note}: ${r.arm}, position ${r.pos ?? "none"}`);
    show(r.txs);
  } else if (cmd !== "status") throw new Error(`unknown command ${cmd}`);
  if (cmd !== "status") await new Promise((r) => setTimeout(r, 4000)); // let the mirror node catch up
  const tokens = await Promise.all([SAUCER_TESTNET.tokens.SAUCE, SAUCER_TESTNET.tokens.USDC, SAUCER_TESTNET.whbar].map((t) => tokenBalance(accountId, t)));
  console.log(`\n${accountId} (${me}): ${(await hbarBalance(accountId)).toFixed(4)} HBAR, SAUCE ${Number(tokens[0]) / 1e6}, USDC ${Number(tokens[1]) / 1e6}, WHBAR ${Number(tokens[2]) / 1e8}`);
  for (const p of await heldPositions(accountId)) console.log(`  position #${p.serial}: ${p.arm ?? "not one of ours"}, ticks ${p.tickLower} to ${p.tickUpper}, liquidity ${p.liquidity}`);
  for (const [id, pool] of Object.entries(TESTNET_POOLS)) console.log(`  ${pool.name} (testnet twin of mainnet pool ${id}): tick ${await poolTick(pool.id)}`);
} finally {
  client.close();
}
