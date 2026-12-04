// Keeps data/swaps-<network>-<pool>.json up to date: whole days are fetched once, the current day is
// fetched again on every run until it is complete. Used by the one-off fetch and by the hourly agent.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fetchSwaps, type Swap } from "./mirror";
import type { PoolConfig } from "./pool";

export const swapFile = (pool: PoolConfig, dir = "data") => `${dir}/swaps-${pool.network}-${pool.poolId}.json`;

// `dir` holds the file; if it has none yet, the committed snapshot in data/ seeds it.
export async function syncPool(pool: PoolConfig, start: number, end: number, dir = "data"): Promise<number> {
  const file = swapFile(pool, dir);
  const seed = [file, swapFile(pool)].find((f) => existsSync(f));
  const old = seed ? JSON.parse(readFileSync(seed, "utf8")) : null;
  const cache: Record<string, Swap[]> = old?.start === start ? old.byDay ?? {} : {};
  const known = old?.start === start ? old.end : start; // everything before this was already final
  const dayStarts: number[] = [];
  for (let t = start; t < end; t += 86400) dayStarts.push(t);

  async function worker(queue: number[]) {
    while (queue.length) {
      const d = queue.shift()!;
      const key = String(d);
      // A day is final once the file already covered all of it.
      if (cache[key] && d + 86400 <= known) continue;
      cache[key] = await fetchSwaps(pool, d, Math.min(d + 86400, end));
    }
  }
  const queue = [...dayStarts];
  await Promise.all([worker(queue), worker(queue), worker(queue), worker(queue)]);

  const byDay: Record<string, Swap[]> = {};
  for (const d of dayStarts) byDay[String(d)] = cache[String(d)];
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ pool: pool.contractId, start, end, byDay }));
  return Object.values(byDay).reduce((a, s) => a + s.length, 0);
}
