// Concentrated-liquidity math (Uniswap v3, which SaucerSwap V2 forks) and an hour-by-hour simulator
// that scores a liquidity range against the real swaps that hit the pool.
//
// Conventions: s = sqrt(P), P = token1 raw per token0 raw (token1 is WHBAR in every pool we read).
// Values are kept in raw token0 units unless a name says Usd.
import type { Swap } from "./mirror";
import type { PoolConfig } from "./pool";

// The range widths Probably compares in every pool. "Sit out" (no liquidity, hold your tokens) is
// the extra option with a known edge of zero.
export const WIDTHS = [
  { id: "w1", label: "±1%", halfWidth: 0.01 },
  { id: "w2.5", label: "±2.5%", halfWidth: 0.025 },
  { id: "w5", label: "±5%", halfWidth: 0.05 },
  { id: "w10", label: "±10%", halfWidth: 0.1 },
  { id: "w20", label: "±20%", halfWidth: 0.2 },
] as const;

export type Arm = { id: string; label: string; poolId: number | null; halfWidth: number | null };
export const OUT: Arm = { id: "out", label: "Sit out", poolId: null, halfWidth: null };

export type Costs = {
  gasPerMoveUsd: number; // network fees to burn the old position and mint a new one
};

// What one move costs, measured on SaucerSwap V2 testnet on Dec 4 2026 (Hedera fees are set in dollars, so
// mainnet pays the same): close 0.43 HBAR, unwrap the WHBAR it pays out 1.41, swap 0.34, open 1.32 to 1.38,
// plus SaucerSwap's $0.05 mint fee (read from the mainnet factory), at $0.0487 an HBAR: $0.22.
export const MEASURED_COSTS: Costs = { gasPerMoveUsd: 0.22 };

// Token amounts held by liquidity L in range [sa, sb] when the pool's sqrt price is s.
export function amounts(L: number, s: number, sa: number, sb: number): { a0: number; a1: number } {
  if (s <= sa) return { a0: L * (1 / sa - 1 / sb), a1: 0 };
  if (s >= sb) return { a0: 0, a1: L * (sb - sa) };
  return { a0: L * (1 / s - 1 / sb), a1: L * (s - sa) };
}

export const valueRaw0 = (a0: number, a1: number, s: number) => a0 + a1 / (s * s);

// Liquidity that a position worth `value` (raw token0) buys in [sa, sb] at sqrt price s.
export function liquidityFor(value: number, s: number, sa: number, sb: number): number {
  const u = amounts(1, s, sa, sb);
  return value / valueRaw0(u.a0, u.a1, s);
}

export function rangeAround(s: number, halfWidth: number): { sa: number; sb: number } {
  const k = Math.sqrt(1 + halfWidth);
  return { sa: s / k, sb: s * k };
}

// Share of a swap's input that traded inside [sa, sb]. A swap moving the price from s0 to s1
// spends token1 in proportion to the change in s, and token0 in proportion to the change in 1/s.
export function insideFraction(s0: number, s1: number, sa: number, sb: number, token1In: boolean): number {
  if (s0 === s1) return s1 >= sa && s1 < sb ? 1 : 0;
  if (token1In) {
    const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    return Math.max(0, Math.min(hi, sb) - Math.max(lo, sa)) / (hi - lo);
  }
  const lo = Math.min(1 / s0, 1 / s1), hi = Math.max(1 / s0, 1 / s1);
  return Math.max(0, Math.min(hi, 1 / sa) - Math.max(lo, 1 / sb)) / (hi - lo);
}

export type HourResult = {
  edgeUsdPer1k: number; // fees plus rewards minus price drift minus costs, versus holding the same tokens
  feesUsdPer1k: number;
  rewardsUsdPer1k: number;
  costUsdPer1k: number;
  inRange: number; // share of the hour's swap volume that traded inside the range (0..1)
  moved: boolean; // burned and re-minted this hour
};

// One liquidity strategy, stepped an hour at a time. Width can change (that is how the agent acts).
export class RangeStrategy {
  halfWidth: number | null;
  sa = 0;
  sb = 0;
  L = 0;
  b0 = 0; // tokens outside the position (idle, plus collected fees and rewards), raw
  b1 = 0;
  fixed: boolean; // "set and forget": placed once, never moved (what most LPs do)
  private startUsd: number;
  private started = false;
  private recentre = false;

  // startUsd: dollars to start with, converted at the first hour's prices.
  constructor(halfWidth: number | null, startUsd: number, opts: { fixed?: boolean } = {}) {
    this.halfWidth = halfWidth;
    this.startUsd = startUsd;
    this.fixed = opts.fixed ?? false;
  }

  // Change width (the agent's action). The position is burned and re-minted at the next step.
  setWidth(halfWidth: number | null) {
    if (halfWidth === this.halfWidth) return;
    this.halfWidth = halfWidth;
    this.recentre = true;
  }

  // Everything the strategy owns, valued in raw token0 at sqrt price s.
  total(s: number): number {
    const p = this.L > 0 ? amounts(this.L, s, this.sa, this.sb) : { a0: 0, a1: 0 };
    return valueRaw0(p.a0 + this.b0, p.a1 + this.b1, s);
  }

  // Token balances (position plus idle), raw.
  tokens(s: number): { a0: number; a1: number } {
    const p = this.L > 0 ? amounts(this.L, s, this.sa, this.sb) : { a0: 0, a1: 0 };
    return { a0: p.a0 + this.b0, a1: p.a1 + this.b1 };
  }

  private burn(s: number) {
    if (this.L <= 0) return;
    const p = amounts(this.L, s, this.sa, this.sb);
    this.b0 += p.a0;
    this.b1 += p.a1;
    this.L = 0;
  }

  // Run one hour. sStart: sqrt price at the top of the hour. swaps: that hour's swaps, oldest first.
  // hour: [t0, t0 + 3600) and the pool's active liquidity at t0, for time-weighting LARI rewards.
  step(
    sStart: number,
    swaps: Swap[],
    pool: PoolConfig,
    costs: Costs,
    usdPerRaw0: number,
    hour?: { t0: number; lActive: number; lariUsdPerHour: number },
  ): HourResult {
    if (!this.started) {
      // Everyone starts with the same $ in a 50/50 mix of USDC and HBAR.
      const startValue = this.startUsd / usdPerRaw0;
      this.b0 = startValue / 2;
      this.b1 = (startValue / 2) * sStart * sStart;
      this.started = true;
    }
    const P = sStart * sStart;
    const per1k = 1000 / (this.total(sStart) * usdPerRaw0);
    const gasRaw0 = costs.gasPerMoveUsd / usdPerRaw0;
    let costRaw0 = 0;
    let moved = false;

    if (this.halfWidth === null) {
      // Sitting out: burn any open position (half a move's network fees) and hold the tokens.
      if (this.L > 0) {
        this.burn(sStart);
        costRaw0 += gasRaw0 / 2;
        this.b0 -= costRaw0;
        moved = true;
      }
      this.recentre = false;
      return { edgeUsdPer1k: -costRaw0 * usdPerRaw0 * per1k, feesUsdPer1k: 0, rewardsUsdPer1k: 0, costUsdPer1k: costRaw0 * usdPerRaw0 * per1k, inRange: 0, moved };
    }

    // (Re-)mint around the price when asked to, when there is no position, or when the price has
    // left the range (a fixed position is never moved once placed).
    if (this.recentre || this.L === 0 || (!this.fixed && (sStart <= this.sa || sStart >= this.sb))) {
      this.burn(sStart);
      const { sa, sb } = rangeAround(sStart, this.halfWidth);
      const V = valueRaw0(this.b0, this.b1, sStart);
      const u = amounts(1, sStart, sa, sb);
      const targetShare0 = u.a0 / valueRaw0(u.a0, u.a1, sStart);
      // Swapping into the new mix pays the pool fee on the amount swapped, plus network fees.
      const swapped = Math.abs(targetShare0 - this.b0 / V) * V;
      costRaw0 += swapped * (pool.feePips / 1e6) + gasRaw0;
      this.sa = sa;
      this.sb = sb;
      this.L = liquidityFor(V - costRaw0, sStart, sa, sb);
      this.b0 = 0;
      this.b1 = 0;
      this.recentre = false;
      moved = true;
    }

    const start = amounts(this.L, sStart, this.sa, this.sb);
    let fee0 = 0, fee1 = 0, volIn = 0, volInside = 0;
    let sPrev = sStart;
    const feeRate = (pool.feePips / 1e6) * pool.lpShare;
    // LARI: time-weighted share of in-range liquidity ("liquidity hours").
    let tPrev = hour?.t0 ?? 0;
    let lPrev = hour?.lActive ?? 0;
    let shareHours = 0;
    const accrue = (until: number) => {
      if (!hour || lPrev <= 0) return;
      if (sPrev > this.sa && sPrev < this.sb) shareHours += (this.L / (lPrev + this.L)) * ((until - tPrev) / 3600);
    };
    for (const sw of swaps) {
      accrue(sw.t);
      const token1In = sw.a1 > 0;
      const f = insideFraction(sPrev, sw.sp, this.sa, this.sb, token1In);
      const share = this.L / (sw.L + this.L);
      const inRaw0 = token1In ? sw.a1 / (sw.sp * sw.sp) : sw.a0;
      volIn += inRaw0;
      volInside += inRaw0 * f;
      if (token1In) fee1 += sw.a1 * feeRate * share * f;
      else fee0 += sw.a0 * feeRate * share * f;
      sPrev = sw.sp;
      tPrev = sw.t;
      lPrev = sw.L;
    }
    if (hour) accrue(hour.t0 + 3600);
    const sEnd = sPrev;
    const end = amounts(this.L, sEnd, this.sa, this.sb);
    const rewardsRaw0 = hour ? (hour.lariUsdPerHour * shareHours) / usdPerRaw0 : 0;
    const feesRaw0 = fee0 + fee1 / (sEnd * sEnd);
    // Fees and rewards are collected as tokens and held until the next move.
    this.b0 += fee0 + rewardsRaw0;
    this.b1 += fee1;

    // Edge this hour: the position against simply holding the tokens it started the hour with.
    const edgeRaw0 = valueRaw0(end.a0, end.a1, sEnd) + feesRaw0 + rewardsRaw0 - valueRaw0(start.a0, start.a1, sEnd) - costRaw0;
    void P;
    return {
      edgeUsdPer1k: edgeRaw0 * usdPerRaw0 * per1k,
      feesUsdPer1k: feesRaw0 * usdPerRaw0 * per1k,
      rewardsUsdPer1k: rewardsRaw0 * usdPerRaw0 * per1k,
      costUsdPer1k: costRaw0 * usdPerRaw0 * per1k,
      inRange: volIn > 0 ? volInside / volIn : sEnd > this.sa && sEnd < this.sb ? 1 : 0,
      moved,
    };
  }
}
