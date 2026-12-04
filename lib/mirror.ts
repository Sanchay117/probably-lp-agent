// Reads real SaucerSwap V2 swaps from the public Hedera mirror node.
import { MIRROR, SWAP_TOPIC, type PoolConfig } from "./pool";

export type Swap = {
  t: number; // consensus time, seconds (float)
  a0: number; // pool delta of token0, raw units (positive = paid into the pool)
  a1: number; // pool delta of token1, raw units
  sp: number; // sqrt(price) after the swap, as a float (sqrtPriceX96 / 2^96)
  L: number; // active liquidity after the swap, raw v3 units
  tick: number;
  tx: string; // transaction hash
};

const Q96 = 2 ** 96;

function word(data: string, i: number): string {
  return data.slice(2 + i * 64, 2 + (i + 1) * 64);
}

function signed(hex: string): bigint {
  let v = BigInt("0x" + hex);
  if (v >> 255n) v -= 1n << 256n;
  return v;
}

type MirrorLog = {
  timestamp: string;
  data: string;
  topics: string[];
  transaction_hash: string;
  index: number;
};

export function decodeSwap(log: MirrorLog): Swap {
  const d = log.data;
  return {
    t: Number(log.timestamp),
    a0: Number(signed(word(d, 0))),
    a1: Number(signed(word(d, 1))),
    sp: Number(BigInt("0x" + word(d, 2))) / Q96,
    L: Number(BigInt("0x" + word(d, 3))),
    tick: Number(signed(word(d, 4))),
    tx: log.transaction_hash,
  };
}

async function getJson(url: string, tries = 5): Promise<any> {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { headers: { accept: "application/json" } });
      if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
      return await r.json();
    } catch (e) {
      if (i >= tries - 1) throw e;
      await new Promise((res) => setTimeout(res, 500 * 2 ** i));
    }
  }
}

// All swaps in [from, to) (unix seconds), oldest first. The mirror node pages 100 logs at a time.
export async function fetchSwaps(pool: PoolConfig, from: number, to: number): Promise<Swap[]> {
  const base = MIRROR[pool.network];
  let url: string | null =
    `${base}/api/v1/contracts/${pool.contractId}/results/logs` +
    `?topic0=${SWAP_TOPIC}&timestamp=gte:${from.toFixed(9)}&timestamp=lt:${to.toFixed(9)}&order=asc&limit=100`;
  const out: Swap[] = [];
  while (url) {
    const j: { logs: MirrorLog[]; links?: { next?: string | null } } = await getJson(url);
    for (const l of j.logs ?? []) out.push(decodeSwap(l));
    url = j.links?.next ? base + j.links.next : null;
  }
  return out;
}

// The last swap at or before time t: gives the pool's price and active liquidity at that moment.
export async function lastSwapBefore(pool: PoolConfig, t: number): Promise<Swap | null> {
  const base = MIRROR[pool.network];
  const url =
    `${base}/api/v1/contracts/${pool.contractId}/results/logs` +
    `?topic0=${SWAP_TOPIC}&timestamp=lte:${t.toFixed(9)}&timestamp=gt:${(t - 7 * 86400).toFixed(9)}&order=desc&limit=1`;
  const j = await getJson(url);
  const l = j.logs?.[0];
  return l ? decodeSwap(l) : null;
}
