// What the agent believes about each range: a discounted estimate of its hourly edge over holding,
// and how sure it is that each range is the best one right now (Thompson-style sampling).

export type Belief = {
  w: number; // discounted count of hours seen
  s: number; // discounted sum of hourly edge ($ per $1,000)
  q: number; // discounted sum of squares
  n: number; // plain count of hours seen
};

// Half-life of about a day: an hour's evidence counts half as much 23 hours later.
export const GAMMA = 0.97;
const VAR_FLOOR = 0.01 ** 2; // $0.01 per $1,000 per hour

export const emptyBelief = (): Belief => ({ w: 0, s: 0, q: 0, n: 0 });

export function update(b: Belief, r: number, gamma = GAMMA): Belief {
  return { w: gamma * b.w + 1, s: gamma * b.s + r, q: gamma * b.q + r * r, n: b.n + 1 };
}

export function mean(b: Belief): number {
  return b.w > 0 ? b.s / b.w : 0;
}

// Standard error of the mean, with a weak prior (two pseudo-hours at a $0.50 spread) so a
// range with little data is treated as uncertain rather than certain.
export function stderr(b: Belief): number {
  if (b.w === 0) return 0.5;
  const m = mean(b);
  const v = Math.max(b.q / b.w - m * m, VAR_FLOOR);
  const priorW = 2, priorV = 0.5 ** 2;
  return Math.sqrt((v * b.w + priorV * priorW) / (b.w + priorW) / (b.w + priorW));
}

// Small seeded RNG so the same data gives the same probabilities (and the HCS log can be re-checked).
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(r: () => number): number {
  const u = Math.max(r(), 1e-12), v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Probability that each arm has the highest true edge, by sampling from each belief.
// `fixed` arms (sitting out) have a known edge of exactly zero.
export function probBest(
  beliefs: Record<string, Belief>,
  fixed: Record<string, number>,
  draws = 4000,
  seed = 7,
): Record<string, number> {
  const ids = [...Object.keys(fixed), ...Object.keys(beliefs)];
  const wins: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const r = rng(seed);
  for (let i = 0; i < draws; i++) {
    let best = "", bestV = -Infinity;
    for (const id of ids) {
      const v = id in fixed ? fixed[id] : mean(beliefs[id]) + stderr(beliefs[id]) * normal(r);
      if (v > bestV) { bestV = v; best = id; }
    }
    wins[best]++;
  }
  return Object.fromEntries(ids.map((id) => [id, wins[id] / draws]));
}
