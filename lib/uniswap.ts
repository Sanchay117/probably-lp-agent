// The same agent on Uniswap v3. SaucerSwap V2 is a Uniswap v3 fork, so the engine's math (lib/lp.ts) and
// its swap format (lib/mirror.ts) are Uniswap v3's own. This file adds Uniswap's pools on Ethereum, reads
// their Swap events from any Ethereum RPC, and prices them in dollars: USDC is token0 in both pools, so a
// raw unit of token0 is worth exactly $0.000001 and no oracle is needed.
import { decodeSwap, type Swap } from "./mirror";
import type { PoolConfig } from "./pool";
import { RangeStrategy, WIDTHS, type Arm, type Costs } from "./lp";
import type { HourScore, Scored } from "./replay";

// Blocks and fees from publicnode; logs from MEV Blocker's RPC, the one keyless RPC we found that serves
// month-old logs in 2,000-block ranges (tested Dec 4 against publicnode, dRPC, LlamaRPC, 1RPC, Blast, Ankr,
// Merkle and BlockRazor, which refuse old logs, cap ranges at 10 to 100 blocks, or need a key).
export const ETH_RPC = process.env.ETH_RPC_URL || "https://ethereum-rpc.publicnode.com";
export const LOGS_RPC = process.env.ETH_LOGS_RPC_URL || "https://rpc.mevblocker.io";
export const UNISWAP = {
  factory: "0x1F98431c8aD98523631AE4a59f267346ea31F984", // UniswapV3Factory, Ethereum mainnet
  positionManager: "0xC36442b4a4522E871399CD717aBDD847Ab11FE88", // NonfungiblePositionManager
  swapRouter02: "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45",
  usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48",
  weth: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
};

// Ethereum's two big ETH/USDC pools: Factory.getPool(USDC, WETH, fee), checked on chain Dec 4 2026.
// lpShare is what LPs keep after Uniswap's protocol fee, read from slot0().feeProtocol on Dec 4 2026:
// 68 (1/4 to the protocol) in the 0.05% pool and 102 (1/6) in the 0.3% pool. scripts/uniswap.ts checks the
// pools emitted no SetFeeProtocol event inside the replay window, so the share held all window.
export const UNI_POOLS: Record<number, PoolConfig> = {
  101: {
    network: "mainnet", poolId: 101, contractId: "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640", name: "ETH/USDC 0.05%",
    token0: { id: UNISWAP.usdc, symbol: "USDC", decimals: 6 }, token1: { id: UNISWAP.weth, symbol: "ETH", decimals: 18 },
    feePips: 500, tickSpacing: 10, lpShare: 3 / 4,
  },
  103: {
    network: "mainnet", poolId: 103, contractId: "0x8ad599c3A0ff1De082011EFDDc58f1908eb6e6D8", name: "ETH/USDC 0.3%",
    token0: { id: UNISWAP.usdc, symbol: "USDC", decimals: 6 }, token1: { id: UNISWAP.weth, symbol: "ETH", decimals: 18 },
    feePips: 3000, tickSpacing: 60, lpShare: 5 / 6,
  },
};
export const UNI_POOL_IDS = [101, 103];
export const PRICE_POOL = 101; // prices ETH for the brake and the charts
export const SWAP_TOPIC = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"; // Swap(address,address,int256,int256,uint160,uint128,int24)
export const SET_FEE_PROTOCOL_TOPIC = "0x973d8d92bb299f4af6ce49b52a8adb85ae46b9f214c4c4fc06ac77401237b133"; // SetFeeProtocol(uint8,uint8,uint8,uint8)

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function rpc<T = any>(method: string, params: unknown[], tries = 6): Promise<T> {
  const url = method === "eth_getLogs" ? LOGS_RPC : ETH_RPC;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(30_000) });
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      const j = (await r.json()) as { result?: T; error?: { message: string } };
      if (j.error) throw new Error(j.error.message);
      return j.result as T;
    } catch (e) {
      if (i >= tries - 1) throw e;
      await pause(500 * 2 ** i);
    }
  }
}
const hex = (n: number) => `0x${n.toString(16)}`;
export const blockTime = async (n: number) => Number.parseInt((await rpc<{ timestamp: string }>("eth_getBlockByNumber", [hex(n), false])).timestamp, 16);

// The first block at or after time t (binary search on block timestamps).
export async function blockAt(t: number): Promise<number> {
  let hi = Number.parseInt(await rpc<string>("eth_blockNumber", []), 16);
  let lo = hi - Math.ceil((Date.now() / 1000 - t) / 12) - 20_000;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await blockTime(mid)) < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

type RpcLog = { address: string; topics: string[]; data: string; blockNumber: string; blockTimestamp?: string; transactionHash: string; logIndex: string };

// Every Swap in [fromBlock, toBlock], oldest first, decoded exactly like SaucerSwap's (same event). Also
// returns any SetFeeProtocol events, which would change what LPs keep.
export async function fetchUniSwaps(pool: PoolConfig, fromBlock: number, toBlock: number, log: (s: string) => void = () => {}) {
  const ranges: [number, number][] = [];
  for (let b = fromBlock; b <= toBlock; b += 2000) ranges.push([b, Math.min(toBlock, b + 1999)]);
  const parts: Swap[][] = new Array(ranges.length);
  const feeChanges: string[] = [];
  let done = 0;
  async function get(lo: number, hi: number): Promise<RpcLog[]> {
    try {
      return await rpc<RpcLog[]>("eth_getLogs", [{ address: pool.contractId, fromBlock: hex(lo), toBlock: hex(hi), topics: [[SWAP_TOPIC, SET_FEE_PROTOCOL_TOPIC]] }], 3);
    } catch (e) {
      if (hi - lo < 50) throw e;
      const mid = Math.floor((lo + hi) / 2); // too many results for one call: split the range
      return [...(await get(lo, mid)), ...(await get(mid + 1, hi))];
    }
  }
  const queue = ranges.map((r, i) => ({ r, i }));
  async function worker() {
    while (queue.length) {
      const { r, i } = queue.shift()!;
      const logs = await get(r[0], r[1]);
      const times = new Map<string, number>();
      for (const l of logs) if (!l.blockTimestamp && !times.has(l.blockNumber)) times.set(l.blockNumber, await blockTime(Number.parseInt(l.blockNumber, 16)));
      parts[i] = [];
      for (const l of logs) {
        if (l.topics[0] === SET_FEE_PROTOCOL_TOPIC) {
          feeChanges.push(`block ${Number.parseInt(l.blockNumber, 16)}: ${l.data}`);
          continue;
        }
        const ts = l.blockTimestamp ? Number.parseInt(l.blockTimestamp, 16) : times.get(l.blockNumber)!;
        // Log index as a fraction keeps swaps in one block in order (Hedera's timestamps already are).
        parts[i].push(decodeSwap({ timestamp: String(ts + Number.parseInt(l.logIndex, 16) / 1e6), data: l.data, topics: l.topics, transaction_hash: l.transactionHash, index: 0 }));
      }
      if (++done % 10 === 0) log(`${pool.name}: ${done} of ${ranges.length} block ranges`);
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  return { swaps: parts.flat(), feeChanges };
}

// Compact on-disk form: [t, a0, a1, sp, L, tick] (no transaction hashes, to keep the file small).
export const packSwaps = (s: Swap[]) => s.map((w) => [w.t, w.a0, w.a1, w.sp, w.L, w.tick]);
export const unpackSwaps = (rows: number[][]): Swap[] => rows.map(([t, a0, a1, sp, L, tick]) => ({ t, a0, a1, sp, L, tick, tx: "" }));

export const ethUsd = (s: number, pool = UNI_POOLS[PRICE_POOL]) => 1 / (s * s * 10 ** (pool.token0.decimals - pool.token1.decimals));

export function buildUniArms(): Arm[] {
  return UNI_POOL_IDS.flatMap((id) => WIDTHS.map((w) => ({ id: `${id}:${w.id}`, label: `${UNI_POOLS[id].name} ${w.label}`, poolId: id, halfWidth: w.halfWidth })));
}

// scoreHours (lib/replay.ts) for Uniswap: every pool and range against holding the same tokens, each hour,
// with $1,000. `hbarUsd` in the result holds ETH's price here, and movePct ETH's hourly move.
export function scoreUniswap(series: { pool: PoolConfig; swaps: Swap[] }[], start: number, end: number, opts: { costs: Costs; worthFrom?: number }): Scored {
  const arms = buildUniArms();
  const hourStarts: number[] = [];
  for (let t = start; t < end; t += 3600) hourStarts.push(t);
  const byHour = new Map<number, Map<number, Swap[]>>(hourStarts.map((h) => [h, new Map(UNI_POOL_IDS.map((id) => [id, [] as Swap[]]))]));
  for (const s of series) for (const sw of s.swaps) {
    if (sw.t < start || sw.t >= end) continue;
    byHour.get(Math.floor((sw.t - start) / 3600) * 3600 + start)!.get(s.pool.poolId)!.push(sw);
  }
  const strategies = new Map(arms.map((a) => [a.id, new RangeStrategy(a.halfWidth, 1000)]));
  const fixed = new Map(WIDTHS.map((w) => [w.id, new RangeStrategy(w.halfWidth, 1000, { fixed: true })]));
  let hold0 = 0, hold1 = 0;
  const tip: Record<number, { s: number; L: number }> = {};
  for (const s of series) {
    const first = s.swaps.filter((w) => w.t < start).at(-1) ?? s.swaps.find((w) => w.t >= start);
    tip[s.pool.poolId] = { s: first?.sp ?? 1, L: first?.L ?? 0 };
  }
  const USD_PER_RAW_USDC = 1e-6;
  let prev = ethUsd(tip[PRICE_POOL].s);
  const worthFrom = opts.worthFrom ?? Infinity;
  const hours: HourScore[] = [];
  for (const h of hourStarts) {
    const hourSwaps = byHour.get(h)!;
    const price = ethUsd(tip[PRICE_POOL].s);
    const edges: Record<string, number> = {};
    const parts: Record<string, { fees: number; rewards: number; cost: number }> = {};
    for (const a of arms) {
      const p = UNI_POOLS[a.poolId!];
      const r = strategies.get(a.id)!.step(tip[p.poolId].s, hourSwaps.get(p.poolId)!, p, opts.costs, USD_PER_RAW_USDC);
      edges[a.id] = r.edgeUsdPer1k;
      parts[a.id] = { fees: r.feesUsdPer1k, rewards: 0, cost: r.costUsdPer1k };
    }
    const tracking = h >= worthFrom;
    if (tracking) {
      if (hold0 === 0) {
        hold0 = 500e6;
        hold1 = 500e6 * tip[PRICE_POOL].s ** 2;
      }
      for (const [, f] of fixed) f.step(tip[PRICE_POOL].s, hourSwaps.get(PRICE_POOL)!, UNI_POOLS[PRICE_POOL], opts.costs, USD_PER_RAW_USDC);
    }
    for (const id of UNI_POOL_IDS) {
      const sw = hourSwaps.get(id)!;
      if (sw.length) tip[id] = { s: sw[sw.length - 1].sp, L: sw[sw.length - 1].L };
    }
    const s = tip[PRICE_POOL].s;
    hours.push({
      t: h,
      hbarUsd: price,
      movePct: (price / prev - 1) * 100,
      swaps: Object.fromEntries(UNI_POOL_IDS.map((id) => [id, hourSwaps.get(id)!.length])),
      edges,
      parts,
      worth: tracking ? { hold: (hold0 + hold1 / s ** 2) / 1e6, fixed: Object.fromEntries([...fixed].map(([id, f]) => [id, f.total(s) / 1e6])) } : undefined,
    });
    prev = price;
  }
  const last = ethUsd(tip[PRICE_POOL].s);
  return { hours, arms, next: { t: end, hbarUsd: last, movePct: (last / prev - 1) * 100 } };
}
