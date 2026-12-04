# Feedback for Uniswap

Probably is an LP agent. Every hour it decides which pool and how tight a range pays more than holding, or whether to sit out. It was built for SaucerSwap V2 on Hedera, which is a Uniswap v3 fork, and then run unchanged on Uniswap v3's two ETH/USDC pools on Ethereum (`lib/uniswap.ts`, `scripts/uniswap.ts`). This is what we ran into, written during the build (ETHGlobal Agentic Markets, Dec 4 to 6 2026).

## What worked well

- **v3's design travels.** One Swap event decoder (`decodeSwap` in `lib/mirror.ts`) reads both SaucerSwap's mirror-node logs and Uniswap's `eth_getLogs` output, because the event is the same. The range math in `lib/lp.ts` (amounts for a liquidity at a price, liquidity for a value, the share of a swap that trades inside a range) needed no change at all. The event carries the price, active liquidity and tick after every swap, so a simulator can rebuild what an LP earned without reading any other state.
- **`Factory.getPool` and `slot0` answer the basic questions on chain.** We checked both pools' addresses, token order and tick spacing with `getPool(USDC, WETH, fee)`, and read the protocol fee from `slot0().feeProtocol`, without trusting any off-chain list.
- **NonfungiblePositionManager's `multicall`** made closing a position one transaction (`decreaseLiquidity`, `collect`, `burn`). That matters for an agent that re-ranges: fewer transactions to fail halfway.

## What slowed us down

1. **Historical swaps without an API key.** An LP tool needs a pool's swap history first. The subgraph needs a Graph API key. Of ten public Ethereum RPCs we tried on Dec 4, most refused month-old logs (publicnode: "Archive requests require a personal token"), or capped `eth_getLogs` at 10 to 100 blocks (dRPC, Blast, BlockRazor, 1RPC). Some rate-limited or errored (Merkle, LlamaRPC), or needed a key (Ankr). Only MEV Blocker's RPC served 2,000-block ranges. **Suggestion:** a keyless, rate-limited endpoint (or a published dataset) of swaps per pool, with the event fields as they are. Every LP tool and every agent starts there.
2. **What LPs actually keep takes some digging.** With the protocol fee on, LPs in the ETH/USDC 0.05% pool keep 3/4 of the swap fee and in the 0.3% pool 5/6. We read that from `slot0().feeProtocol`, which packs two 4-bit denominators (68 and 102 here). A simulator that assumes LPs keep the whole fee overstates their fees by 33% in the first pool and 20% in the second. **Suggestion:** show the LP share next to the fee tier wherever pools are listed, and spell out the packing (`fee0 + (fee1 << 4)`, LP share `1 - 1/denominator`) in the v3 docs.
3. **We had to measure what a re-range costs.** We didn't find typical gas figures for opening, closing and re-ranging a position, so we did it on the mainnet contracts on a local fork (`scripts/uniswap-gas.ts`): closing took 222,020 gas, the swap 116,274 and opening 414,607, for 752,901 gas in all (second round, warm storage). Opening is over half of it. At the test window's median base fee plus a typical tip (0.22 gwei) that was $0.26 a move on Dec 4, close to the $0.22 a move costs on Hedera. **Suggestion:** publish typical gas for open, close and re-range per version (v3 and v4), so agent builders can price moves without forking mainnet.

## What we didn't get to

- v4. Its singleton pool manager and flash accounting should make a re-range much cheaper than v3's three transfers per step, which would change how often an agent like this should move. We'd want to measure it the same way.
- Executing on Uniswap. On Hedera the agent places every decision on SaucerSwap V2 testnet; on Ethereum it only replays real swaps and measures gas.
