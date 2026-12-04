// Downloads every real swap in a SaucerSwap V2 pool for the last N days (cached per day).
// Usage: npx tsx scripts/fetch-swaps.ts <poolId=9> [days=30]
import { POOLS } from "../lib/pool";
import { syncPool, swapFile } from "../lib/sync";

const POOL = POOLS[Number(process.argv[2] ?? 9)];
const days = Number(process.argv[3] ?? 30);
const end = Math.floor(Date.now() / 1000 / 3600) * 3600; // last full hour
const start = end - days * 86400;
const total = await syncPool(POOL, start, end);
console.log(`${POOL.name}: saved ${total} swaps, ${new Date(start * 1000).toISOString()} to ${new Date(end * 1000).toISOString()} -> ${swapFile(POOL)}`);
