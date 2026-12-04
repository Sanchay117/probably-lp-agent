"use client";
// What the agent believes this hour, engraved as a mountain range. Each peak is one of its top four places,
// read from the latest decision on the Hedera topic: further right pays more than holding, a narrower peak
// means it knows that pay better (the standard error of its belief), and the tallest peak is the place that
// came out best most often in its 4,000 draws. Each spark is one more draw from those same beliefs.
import { useEffect, useRef, useState } from "react";
import type { LogMessage } from "@/lib/hcs";
import { money, pct, useLive } from "./Live";

type Peak = { id: string; name: string; short: string; p: number; e: number; se: number };
// stem: how far a label was lifted to clear another, drawn as a thin line back down to its peak
type Mark = { key: string; x: number; y: number; kind: "win" | "peak" | "hold"; text: string; sub?: string; stem?: number };
type Geo = {
  w: number; h: number; lines: number; xs: Float32Array; terrain: Float32Array[];
  yF: number; span: number; yS: number; aMax: number; unit: number;
  holdTop: number; // where the dotted holding line starts: just under its label
  x: (v: number) => number;
  pk: { x: number; s: number; a: number }[];
};

// Decisions logged before Dec 5 carry no standard error. Their peaks get a nominal width.
const SE_FALLBACK = 0.03;
const D0 = 0.6; // depth of the line that carries the summits (0 back, 1 front)
const TAU = 0.2; // how fast the peaks fall away in front of and behind that line
const GAMMA = 1.35; // perspective: lines bunch up toward the back
const HEAD = 44; // room above the tallest summit for its label

function peaksOf(m: LogMessage, labels: Record<string, string>): Peak[] {
  const top = m.top.slice(0, 4);
  const pool = (id: string) => (labels[id] ?? id).replace(/\s*±.*$/, "");
  const lead = top[0]?.[0];
  return top.map(([id, p, e, se]) => {
    const name = id === "out" ? "Sit out" : labels[id] ?? id;
    const same = lead !== undefined && id !== "out" && lead !== "out" && pool(id) === pool(lead);
    const short = id === "out" ? "sit out" : same ? name.slice(pool(id).length).trim() || name : name;
    return { id, name, short, p, e: id === "out" ? 0 : e ?? 0, se: id === "out" ? 0 : se && se > 0 ? se : SE_FALLBACK };
  });
}

// Smooth value noise, for the terrain between the peaks: the engraver's hand, not data.
function hash(i: number, j: number) {
  let h = (i * 374761393 + j * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x: number, y: number) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(i, j), b = hash(i + 1, j), c = hash(i, j + 1), d = hash(i + 1, j + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}
function fbm(x: number, y: number) {
  let v = 0, amp = 0.5, f = 1;
  for (let o = 0; o < 4; o++) { v += amp * noise(x * f, y * f); f *= 2.03; amp *= 0.5; }
  return v;
}

function geometry(w: number, h: number, peaks: Peak[]): Geo {
  const small = w < 560;
  const lines = small ? 30 : 46;
  const step = small ? 2 : 3;
  const yF = h - 6;
  const span = 0.44 * h;
  const yS = yF - span * (1 - D0 ** GAMMA);
  const aMax = Math.max(40, yS - HEAD);
  // The x axis is believed $ an hour per $1,000 over holding. It always includes holding ($0) and three
  // standard errors either side of every peak.
  let lo = 0, hi = 0;
  for (const k of peaks) { lo = Math.min(lo, k.e - 3 * k.se); hi = Math.max(hi, k.e + 3 * k.se); }
  const pad = (hi - lo) * 0.05 || 0.05;
  lo -= pad; hi += pad;
  const unit = (0.8 * w) / (hi - lo);
  const x = (v: number) => 0.1 * w + (v - lo) * unit;
  const n = Math.ceil(w / step) + 1;
  const xs = new Float32Array(n);
  for (let i = 0; i < n; i++) xs[i] = Math.min(w, i * step);
  const terrain: Float32Array[] = [];
  for (let j = 0; j < lines; j++) {
    const d = j / (lines - 1);
    const t = new Float32Array(n);
    for (let i = 0; i < n; i++) t[i] = (fbm(xs[i] / 130 + 3.1, d * 2.2 + 7.3) - 0.47) * (small ? 12 : 18) * (0.4 + 0.6 * d);
    terrain.push(t);
  }
  const pk = peaks.map((k) => ({ x: x(k.e), s: Math.max(small ? 6 : 9, k.se * unit), a: aMax * (0.28 + 0.72 * Math.sqrt(Math.max(0, k.p))) }));
  return { w, h, lines, xs, terrain, yF, span, yS, aMax, unit, holdTop: yS - aMax * 0.46, x, pk };
}

const base = (g: Geo, d: number) => g.yF - g.span * (1 - d ** GAMMA);
const envelope = (d: number) => Math.exp(-((d - D0) ** 2) / (2 * TAU * TAU));
function lift(g: Geo, x: number) {
  let z = 0;
  for (const k of g.pk) { const u = x - k.x; z += k.a * Math.exp(-(u * u) / (2 * k.s * k.s)); }
  return z;
}
const summitLine = (g: Geo) => Math.round(D0 * (g.lines - 1));
// Height of the summit line at x, on screen: where the sparks sit and the labels stand.
function ridge(g: Geo, x: number, rise: number) {
  const j = summitLine(g);
  const d = j / (g.lines - 1);
  const i = Math.max(0, Math.min(g.xs.length - 1, Math.round((x / g.w) * (g.xs.length - 1))));
  return base(g, d) - lift(g, x) * envelope(d) * rise - g.terrain[j][i];
}

function paint(ctx: CanvasRenderingContext2D, g: Geo, rise: number, ground: string) {
  ctx.clearRect(0, 0, g.w, g.h);
  const j0 = summitLine(g);
  const zs = new Float32Array(g.xs.length);
  for (let i = 0; i < g.xs.length; i++) zs[i] = lift(g, g.xs[i]);
  for (let j = 0; j < g.lines; j++) {
    const d = j / (g.lines - 1);
    const b = base(g, d);
    const env = envelope(d) * rise;
    const t = g.terrain[j];
    const line = new Path2D();
    for (let i = 0; i < g.xs.length; i++) {
      const y = b - zs[i] * env - t[i];
      if (i) line.lineTo(g.xs[i], y);
      else line.moveTo(g.xs[i], y);
    }
    // Each line hides what lies behind it, like an engraving of a landscape.
    const fill = new Path2D(line);
    fill.lineTo(g.w, g.h);
    fill.lineTo(0, g.h);
    fill.closePath();
    ctx.fillStyle = ground;
    ctx.fill(fill);
    if (j === j0) {
      const grad = ctx.createLinearGradient(0.1 * g.w, 0, 0.9 * g.w, 0);
      grad.addColorStop(0, "#5146e0");
      grad.addColorStop(0.6, "#00897b");
      grad.addColorStop(1, "#6fae2f");
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.6;
    } else {
      ctx.strokeStyle = `rgba(44, 40, 140, ${(0.14 + 0.6 * d ** 0.9).toFixed(3)})`;
      ctx.lineWidth = 1;
    }
    ctx.stroke(line);
  }
  // Holding, the $0 every peak is measured from.
  const hx = g.x(0);
  ctx.save();
  ctx.setLineDash([2, 4]);
  ctx.strokeStyle = "rgba(15, 29, 31, 0.45)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(hx, g.holdTop);
  ctx.lineTo(hx, g.yF);
  ctx.stroke();
  ctx.restore();
}

function labelsFor(g: Geo, peaks: Peak[]): Mark[] {
  const out: Mark[] = [];
  const boxes: [number, number, number, number][] = [];
  const fits = (x: number, y: number, w: number, h: number) => !boxes.some(([bx, by, bw, bh]) => x - w / 2 < bx + bw / 2 + 8 && x + w / 2 > bx - bw / 2 - 8 && y - h < by + 4 && y > by - bh - 4);
  const place = (m: Mark, w: number, h: number) => {
    const x = Math.max(w / 2 + 2, Math.min(g.w - w / 2 - 2, m.x));
    for (const dy of [0, -18, -36]) {
      if (fits(x, m.y + dy, w, h)) { boxes.push([x, m.y + dy, w, h]); out.push({ ...m, x, y: m.y + dy, stem: m.kind === "peak" && dy ? -dy : undefined }); return; }
    }
  };
  peaks.forEach((k, i) => {
    const x = g.pk[i].x;
    const y = ridge(g, x, 1) - 8;
    if (i === 0) {
      const sub = k.id === "out" ? `${pct(k.p)} sure` : `${pct(k.p)} · ${money(k.e)} an hour`;
      place({ key: k.id, x, y, kind: "win", text: k.name, sub }, Math.max(k.name.length * 8.6, sub.length * 7.3), 40);
    }
  });
  peaks.forEach((k, i) => {
    if (i === 0) return;
    place({ key: k.id, x: g.pk[i].x, y: ridge(g, g.pk[i].x, 1) - 8, kind: "peak", text: k.short }, k.short.length * 7.4 + 4, 16);
  });
  place({ key: "hold", x: g.x(0), y: g.yS - g.aMax * 0.46 - 6, kind: "hold", text: "holding" }, 62, 16);
  const hold = out.find((m) => m.kind === "hold");
  if (hold) g.holdTop = hold.y + 6;
  return out;
}

export default function Range({ initial, labels }: { initial: LogMessage; labels: Record<string, string> }) {
  const live = useLive();
  const m = live.messages[0] ?? initial;
  const art = useRef<HTMLDivElement>(null);
  const lines = useRef<HTMLCanvasElement>(null);
  const sparks = useRef<HTMLCanvasElement>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [ready, setReady] = useState(false);
  const entered = useRef(false); // the entrance plays once, not again when a new hour's decision arrives
  const peaks = peaksOf(m, labels);
  const key = JSON.stringify(peaks.map((k) => [k.id, k.p, k.e, k.se]));

  useEffect(() => {
    const el = art.current, cv = lines.current, sv = sparks.current;
    if (!el || !cv || !sv) return;
    const ctx = cv.getContext("2d");
    const sctx = sv.getContext("2d");
    if (!ctx || !sctx) return;
    const pks: Peak[] = JSON.parse(key).map(([id, p, e, se]: [string, number, number, number]) => ({ id, p, e, se, name: "", short: "" }));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ground = getComputedStyle(document.documentElement).getPropertyValue("--ground").trim() || "#f3f5f2";
    let g: Geo | null = null;
    let rise = still || entered.current ? 1 : 0.45;
    let raf = 0;
    let visible = true;
    let lastSpawn = 0;
    const born = performance.now();
    const flecks: { x: number; y: number; at: number; best: boolean }[] = [];

    const size = () => {
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const c of [cv, sv]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      g = geometry(w, h, pks);
      setMarks(labelsFor(g, peaksOf(m, labels)));
      paint(ctx, g, rise, ground);
    };

    // One draw per place, as in the agent's 4,000: the place whose draw is highest lights up teal.
    const normal = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
    const spawn = (now: number) => {
      if (!g) return;
      const draws = pks.map((k) => k.e + k.se * normal());
      const best = draws.indexOf(Math.max(...draws));
      draws.forEach((v, i) => {
        const x = Math.max(0.1 * g!.w, Math.min(0.9 * g!.w, g!.x(v)));
        flecks.push({ x, y: ridge(g!, x, rise) - 3, at: now, best: i === best });
      });
    };

    const frame = (now: number) => {
      raf = 0;
      if (!g) return;
      if (rise < 1) {
        const k = Math.min(1, (now - born) / 1500);
        rise = 0.45 + 0.55 * (1 - (1 - k) ** 3);
        paint(ctx, g, rise, ground);
        if (k >= 1) { rise = 1; entered.current = true; setReady(true); }
      }
      if (!still && visible && document.visibilityState === "visible" && now - lastSpawn > 150 && rise >= 1) {
        lastSpawn = now;
        spawn(now);
      }
      sctx.clearRect(0, 0, g.w, g.h);
      for (let i = flecks.length - 1; i >= 0; i--) {
        const f = flecks[i];
        const age = (now - f.at) / 1300;
        if (age >= 1) { flecks.splice(i, 1); continue; }
        const y = f.y - 12 * age;
        const a = 1 - age;
        if (f.best) {
          sctx.fillStyle = `rgba(0, 137, 123, ${(0.16 * a).toFixed(3)})`;
          sctx.beginPath(); sctx.arc(f.x, y, 5, 0, Math.PI * 2); sctx.fill();
          sctx.fillStyle = `rgba(0, 137, 123, ${(0.95 * a).toFixed(3)})`;
          sctx.beginPath(); sctx.arc(f.x, y, 2.2, 0, Math.PI * 2); sctx.fill();
        } else {
          sctx.fillStyle = `rgba(44, 40, 140, ${(0.55 * a).toFixed(3)})`;
          sctx.beginPath(); sctx.arc(f.x, y, 1.5, 0, Math.PI * 2); sctx.fill();
        }
      }
      if (rise < 1 || (!still && visible) || flecks.length) raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(frame); };

    size();
    if (rise >= 1) setReady(true);
    kick();
    const ro = new ResizeObserver(() => { size(); kick(); });
    ro.observe(el);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); });
    io.observe(el);
    const onVis = () => kick();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
    // m and labels are read only to name the peaks; key carries every number the drawing uses.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return (
    <figure className={`range${ready ? " is-ready" : ""}`}>
      <div className="range-art" ref={art}>
        <div className="range-lines" aria-hidden="true">
          <canvas ref={lines} />
          <canvas ref={sparks} />
        </div>
        {marks.map((k) => (
          <div key={k.key} className={`pk pk-${k.kind}`} style={{ left: k.x, top: k.y }} aria-hidden="true">
            {k.kind === "win" ? <><b>{k.text}</b>{k.sub}</> : k.text}
            {k.stem ? <span className="pk-stem" style={{ height: k.stem }} /> : null}
          </div>
        ))}
      </div>
      <figcaption className="range-cap">
        <span className="k">What it believes this hour</span> Each peak is one of its top four places. Further right pays more than holding,
        narrower means it knows that pay better, and taller came out best more often in 4,000 draws. Each spark is one more draw.
      </figcaption>
      <ul className="sr-only">
        {peaks.map((k) => (
          <li key={k.id}>{k.name}: {pct(k.p)} likely to be the best place{k.id === "out" ? "" : `, believed ${money(k.e)} an hour per $1,000 over holding`}</li>
        ))}
      </ul>
    </figure>
  );
}
