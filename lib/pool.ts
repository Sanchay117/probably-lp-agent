// The pools Probably reads. IDs, token order and decimals come from SaucerSwap's /v2/pools/full API and
// deployment docs (docs.saucerswap.finance/developers/contracts), read 2026-12-04. In every pool here,
// token1 is WHBAR, so prices are "tinybars per raw unit of token0".

export type PoolConfig = {
  network: "mainnet" | "testnet";
  poolId: number; // SaucerSwap API pool id
  contractId: string; // pool contract (0.0.x)
  name: string; // how people say it, e.g. "SAUCE/HBAR"
  token0: { id: string; symbol: string; decimals: number };
  token1: { id: string; symbol: string; decimals: number };
  feePips: number; // 1500 = 0.15%
  tickSpacing: number;
  lpShare: number; // share of each swap fee paid to LPs (SaucerSwap default 5/6)
};

const WHBAR = { id: "0.0.1456986", symbol: "HBAR", decimals: 8 };

export const POOLS: Record<number, PoolConfig> = {
  9: {
    network: "mainnet", poolId: 9, contractId: "0.0.3964804", name: "HBAR/USDC",
    token0: { id: "0.0.456858", symbol: "USDC", decimals: 6 }, token1: WHBAR,
    feePips: 1500, tickSpacing: 30, lpShare: 5 / 6,
  },
  2: {
    network: "mainnet", poolId: 2, contractId: "0.0.3951117", name: "SAUCE/HBAR",
    token0: { id: "0.0.731861", symbol: "SAUCE", decimals: 6 }, token1: WHBAR,
    feePips: 3000, tickSpacing: 60, lpShare: 5 / 6,
  },
  3: {
    network: "mainnet", poolId: 3, contractId: "0.0.3961531", name: "HBARX/HBAR",
    token0: { id: "0.0.834116", symbol: "HBARX", decimals: 8 }, token1: WHBAR,
    feePips: 1500, tickSpacing: 30, lpShare: 5 / 6,
  },
};

export const MAINNET_HBAR_USDC = POOLS[9];
export const POOL_IDS = [9, 2, 3];

export const MIRROR = {
  mainnet: "https://mainnet-public.mirrornode.hedera.com",
  testnet: "https://testnet.mirrornode.hedera.com",
} as const;

export const SAUCER_API = {
  mainnet: "https://api.saucerswap.finance",
  testnet: "https://test-api.saucerswap.finance",
} as const;

// Uniswap v3 Swap(address,address,int256,int256,uint160,uint128,int24). SaucerSwap V2 is a v3 fork
// and emits the same event (checked against live mirror-node logs on 2026-12-04).
export const SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";

// $ per HBAR from the HBAR/USDC pool's raw price (tinybars per micro-USDC), taking USDC as $1.
export function usdPerHbar(rawPrice: number, pool: PoolConfig = MAINNET_HBAR_USDC): number {
  return 1 / (rawPrice * 10 ** (pool.token0.decimals - pool.token1.decimals));
}

// $ value of one raw unit of token0, given the pool's sqrt price and $ per HBAR (token1 is WHBAR).
export const usdPerRaw0 = (s: number, hbarUsd: number) => (s * s * hbarUsd) / 1e8;

// $ per SAUCE from the SAUCE/HBAR pool's sqrt price (tinybars per micro-SAUCE).
export const usdPerSauce = (sSauceHbar: number, hbarUsd: number) => (sSauceHbar * sSauceHbar * hbarUsd) / 100;

// LARI: SaucerSwap pays SAUCE and HBAR to in-range liquidity over two-week epochs, split between pools
// by weight. Budgets and weights from inputsJson at api.saucerswap.finance/v2/rewards, read 2026-12-04.
// Epoch 80 also pays 200,000 PRSM; its pool split isn't published there, so it isn't counted.
type LariWeights = Record<number, { saucePct: number; hbarPct: number }>;
const W77_79: LariWeights = { 9: { saucePct: 20.79, hbarPct: 50 }, 2: { saucePct: 17.08, hbarPct: 50 }, 3: { saucePct: 4, hbarPct: 0 } };
export const LARI_EPOCHS: { n: number; start: number; end: number; sauce: number; hbar: number; weights: LariWeights }[] = [
  { n: 77, start: 1792429200, end: 1793638800, sauce: 894983, hbar: 23940, weights: W77_79 },
  { n: 78, start: 1793638800, end: 1794848400, sauce: 894983, hbar: 30133, weights: W77_79 },
  { n: 79, start: 1794848400, end: 1796058000, sauce: 894983, hbar: 34970, weights: W77_79 },
  { n: 80, start: 1796058000, end: 1797267600, sauce: 774701, hbar: 38540, weights: { 9: { saucePct: 23.42, hbarPct: 50 }, 2: { saucePct: 19.24, hbarPct: 50 }, 3: { saucePct: 4.5, hbarPct: 0 } } },
];

// $ of LARI a pool pays all its in-range liquidity per hour, at time t (later epochs reuse the last known).
export function lariUsdPerHour(pool: PoolConfig, t: number, hbarUsd: number, sauceUsd: number): number {
  const e = LARI_EPOCHS.find((x) => t >= x.start && t < x.end) ?? LARI_EPOCHS[LARI_EPOCHS.length - 1];
  const w = e.weights[pool.poolId];
  if (!w) return 0;
  return ((e.sauce * w.saucePct) / 100 * sauceUsd + (e.hbar * w.hbarPct) / 100 * hbarUsd) / ((e.end - e.start) / 3600);
}
