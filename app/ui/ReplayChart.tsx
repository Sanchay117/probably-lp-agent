"use client";
// Running total, $ per $1,000 over holding the same tokens, for the agent and three fixed choices.
// Drawn at the container's real width so text stays 12px on a phone. Crosshair and tooltip on hover.
// The first time it comes into view, the 15 days play out left to right, every line at the same hour, with a
// playhead showing the date and the agent's running total; the end labels arrive with the last hour.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Series } from "@/lib/view";
import { easeInOut, useOnView, useProgress } from "./Motion";

const money = (x: number, d = 2) => `${x < 0 ? "−" : x > 0 ? "+" : ""}$${Math.abs(x).toFixed(d)}`;
const day = (t: number) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const stamp = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }) + " UTC";

export default function ReplayChart({ t, series, outSpans }: { t: number[]; series: Series[]; outSpans: [number, number][] }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(720);
  const [hover, setHover] = useState<number | null>(null);
  const p = useProgress(useOnView(box, 0.35), 2800, easeInOut);
  const clipId = "replay-" + useId().replace(/[^a-zA-Z0-9_-]/g, "");
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(300, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const wide = w >= 560;
  const H = wide ? 320 : 280;
  const m = { l: 46, r: wide ? 168 : 58, t: 14, b: 30 };
  const iw = w - m.l - m.r, ih = H - m.t - m.b;
  const all = series.flatMap((s) => s.values);
  const lo = Math.min(0, ...all), hi = Math.max(0, ...all);
  const step = 50;
  const y0 = Math.floor(lo / step) * step, y1 = Math.ceil(hi / step) * step;
  const t0 = t[0], t1 = t[t.length - 1];
  const x = (tt: number) => m.l + ((tt - t0) / (t1 - t0)) * iw;
  const y = (v: number) => m.t + (1 - (v - y0) / (y1 - y0)) * ih;

  const yTicks: number[] = [];
  for (let v = y0; v <= y1 + 1e-9; v += step) yTicks.push(v);
  const xTicks = useMemo(() => {
    const out: number[] = [];
    const first = Math.ceil(t0 / 86400) * 86400;
    for (let d = first; d <= t1; d += 86400 * (wide ? 2 : 4)) out.push(d);
    return out;
  }, [t0, t1, wide]);

  // End labels: sorted by height, pushed apart to at least 15px, with a leader when moved.
  const ends = series
    .map((s) => ({ s, v: s.values[s.values.length - 1], y: y(s.values[s.values.length - 1]) }))
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;

  const path = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(t[i]).toFixed(1)},${y(v).toFixed(1)}`).join("");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- x and y follow from w and the data
  const paths = useMemo(() => series.map((s) => path(s.values)), [series, t, w]);

  // The replay: everything left of the playhead is drawn. The playhead's label names the hour and the agent's
  // running total at that hour, flipping to the left of the line once it passes the middle.
  const playing = p < 1;
  const at = Math.round(p * (t.length - 1));
  const playX = m.l + p * iw;
  const hero = series.find((s) => s.hero) ?? series[0];
  const flip = playX > m.l + iw * 0.55;

  function onMove(e: React.PointerEvent<SVGRectElement>) {
    const r = (e.currentTarget as SVGRectElement).getBoundingClientRect();
    const px = e.clientX - r.left;
    const tt = t0 + (px / r.width) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < t.length; i++) if (Math.abs(t[i] - tt) < Math.abs(t[best] - tt)) best = i;
    setHover(best);
  }

  const tip = hover === null ? null : series.map((s) => ({ s, v: s.values[hover] })).sort((a, b) => b.v - a.v);
  const tipLeft = hover === null ? 0 : Math.min(Math.max(x(t[hover]) + 12, 8), w - 200);

  return (
    <div className="chart" ref={box}>
      <ul className="legend" aria-label="Legend">
        {series.map((s) => (
          <li key={s.id}><svg width="18" height="8" aria-hidden="true"><line x1="1" x2="17" y1="4" y2="4" stroke={s.color} strokeWidth={s.hero ? 3 : 2} strokeOpacity={s.faint ? 0.55 : 1} strokeLinecap="round" /></svg>{s.label}</li>
        ))}
        <li><svg width="18" height="8" aria-hidden="true"><line x1="1" x2="17" y1="4" y2="4" stroke="currentColor" strokeWidth="1" /></svg>Holding the same tokens</li>
        {outSpans.length > 0 && <li><svg width="12" height="10" aria-hidden="true"><rect width="12" height="10" rx="2" className="out-swatch" /></svg>Probably sat out</li>}
      </ul>
      <svg
        width={w}
        height={H}
        role="img"
        aria-label={`Running total in dollars per $1,000 over holding, ${day(t0)} to ${day(t1)}. ${series.map((s) => `${s.label} ends at ${money(s.values[s.values.length - 1], 0)}`).join(", ")}.`}
      >
        {playing && (
          <defs>
            <clipPath id={clipId}>
              <rect x={0} y={0} width={playX} height={H} />
            </clipPath>
          </defs>
        )}
        <g clipPath={playing ? `url(#${clipId})` : undefined}>
          {outSpans.map(([a, b]) => (
            <rect key={a} x={x(a)} y={m.t} width={Math.max(1, x(b) - x(a))} height={ih} className="out-band" />
          ))}
        </g>
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={m.l} x2={m.l + iw} y1={y(v)} y2={y(v)} className={v === 0 ? "zero" : "grid"} />
            <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className="tick">{v === 0 ? "$0" : money(v, 0)}</text>
          </g>
        ))}
        {xTicks.map((d) => (
          <text key={d} x={x(d)} y={H - 8} textAnchor="middle" className="tick">{day(d)}</text>
        ))}
        <g clipPath={playing ? `url(#${clipId})` : undefined}>
          {series.map((s, i) => ({ s, d: paths[i] })).reverse().map(({ s, d }) => (
            <path key={s.id} d={d} fill="none" stroke={s.color} strokeWidth={s.hero ? 3 : 2} strokeOpacity={s.faint ? 0.55 : 1} strokeLinejoin="round" strokeLinecap="round" />
          ))}
        </g>
        {playing && p > 0 && (
          <g className="playhead" pointerEvents="none">
            <line x1={playX} x2={playX} y1={m.t} y2={m.t + ih} />
            <circle cx={playX} cy={y(hero.values[at])} r={4} fill={hero.color} stroke="var(--surface)" strokeWidth={2} />
            <text x={flip ? playX - 8 : playX + 8} y={m.t + 12} textAnchor={flip ? "end" : "start"} className="playhead-t">
              {day(t[at])} <tspan className="playhead-v">{wide ? `${hero.label} ` : ""}{money(hero.values[at])}</tspan>
            </text>
          </g>
        )}
        <g className={`ends${playing ? " is-waiting" : ""}`}>
          {ends.map(({ s, v, y: ly }) => {
            const ey = y(v);
            return (
              <g key={s.id}>
                <circle cx={x(t1)} cy={ey} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                {Math.abs(ly - ey) > 3 && <line x1={x(t1) + 5} y1={ey} x2={x(t1) + 12} y2={ly - 4} className="leader" />}
                <text x={x(t1) + 14} y={ly} className={s.hero ? "end end-hero" : "end"}>
                  {wide ? <><tspan className="end-name">{s.label}</tspan> {money(v)}</> : money(v, 0)}
                </text>
              </g>
            );
          })}
        </g>
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(t[hover])} x2={x(t[hover])} y1={m.t} y2={m.t + ih} className="cross" />
            {series.map((s) => <circle key={s.id} cx={x(t[hover])} cy={y(s.values[hover])} r={4} fill={s.color} stroke="var(--surface)" strokeWidth={2} />)}
          </g>
        )}
        <rect x={m.l} y={m.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove} />
      </svg>
      {tip && hover !== null && (
        <div className="tip" style={{ left: tipLeft, top: 40 }}>
          <p className="tip-t">{stamp(t[hover])}</p>
          {tip.map(({ s, v }) => (
            <p key={s.id} className="tip-row">
              <svg width="12" height="6" aria-hidden="true"><line x1="0" x2="12" y1="3" y2="3" stroke={s.color} strokeWidth="2" strokeOpacity={s.faint ? 0.55 : 1} /></svg>
              <strong>{money(v)}</strong> <span>{s.label}</span>
            </p>
          ))}
        </div>
      )}
      <details className="table-view">
        <summary>Show the numbers, day by day</summary>
        <table>
          <thead><tr><th>End of</th>{series.map((s) => <th key={s.id}>{s.label}</th>)}</tr></thead>
          <tbody>
            {t.map((tt, i) => (i % 24 === 0 || i === t.length - 1) && (
              <tr key={tt}><td>{stamp(tt)}</td>{series.map((s) => <td key={s.id}>{money(s.values[i])}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
