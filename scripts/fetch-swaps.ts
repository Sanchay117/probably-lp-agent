// Downloads every real swap in a SaucerSwap V2 pool for the last N days (cached per day).
// Usage: npx tsx scripts/fetch-swaps.ts <poolId=9> [days=30]
import { writeFileSync, existsSync, readFileSync } from "node:fs";
import { fetchSwaps, type Swap } from "../lib/mirror";
import { POOLS } from "../lib/pool";

const POOL = POOLS[Number(process.argv[2] ?? 9)];
const days = Number(process.argv[3] ?? 30);
const end = Math.floor(Date.now() / 1000 / 3600) * 3600; // last full hour
const start = end - days * 86400;
const file = `data/swaps-${POOL.network}-${POOL.poolId}.json`;

const cache: Record<string, Swap[]> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).byDay ?? {} : {};
const dayStarts: number[] = [];
for (let t = start; t < end; t += 86400) dayStarts.push(t);

let done = 0;
async function worker(queue: number[]) {
  while (queue.length) {
    const d = queue.shift()!;
    const key = String(d);
    const isComplete = d + 86400 <= end - 3600;
    if (!(cache[key] && isComplete)) cache[key] = await fetchSwaps(POOL, d, Math.min(d + 86400, end));
    done++;
  }
}
const queue = [...dayStarts];
await Promise.all([worker(queue), worker(queue), worker(queue), worker(queue)]);

const byDay: Record<string, Swap[]> = {};
for (const d of dayStarts) byDay[String(d)] = cache[String(d)];
const total = Object.values(byDay).reduce((a, s) => a + s.length, 0);
writeFileSync(file, JSON.stringify({ pool: POOL.contractId, start, end, byDay }));
console.log(`${POOL.name}: saved ${total} swaps, ${new Date(start * 1000).toISOString()} to ${new Date(end * 1000).toISOString()} -> ${file}`);
