"use client";
// The rule box: write a rule in plain words, and the agent replays Nov 19 to Dec 4 under it.
import { useEffect, useRef, useState } from "react";
import type { RuleResult } from "@/lib/try-rule";
import { EXAMPLE_RULES } from "@/lib/examples";
import { useTween } from "./Motion";

const money = (x: number) => `${x < 0 ? "−" : "+"}$${Math.abs(x).toFixed(2)}`;
const when = (t: number) =>
  new Date(t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" });

// Each new answer redraws your rule's line from Nov 19 (the path remounts, so its draw animation plays again).
function Spark({ path, base, run }: { path: RuleResult["path"]; base: { t: number; cum: number }[]; run: number }) {
  const W = 320, H = 72, pad = 4;
  const all = [...path, ...base, { t: base[0]?.t ?? 0, cum: 0 }];
  const t0 = Math.min(...all.map((p) => p.t)), t1 = Math.max(...all.map((p) => p.t));
  const lo = Math.min(0, ...all.map((p) => p.cum)), hi = Math.max(0, ...all.map((p) => p.cum));
  const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (W - 2 * pad);
  const y = (v: number) => pad + (1 - (v - lo) / Math.max(1e-9, hi - lo)) * (H - 2 * pad);
  const line = (pts: { t: number; cum: number }[]) => pts.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.cum).toFixed(1)}`).join("");
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Your rule's running total against the default rule's, Nov 19 to Dec 4">
      <line x1={pad} x2={W - pad} y1={y(0)} y2={y(0)} className="spark-zero" />
      <path d={line(base)} className="spark-base" />
      <path key={run} d={line(path)} className="spark-you" pathLength={1} />
    </svg>
  );
}

export default function RuleBox({ examples, base }: { examples: Record<string, RuleResult>; base: { t: number; cum: number }[] }) {
  const [rule, setRule] = useState("");
  const [set, setSet] = useState(0);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<RuleResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [runs, setRuns] = useState(0);
  const [asks, setAsks] = useState(0);
  const out = useRef<HTMLDivElement>(null);
  // The total glides from the last rule's result to this one, so the difference between two rules is visible.
  const total = useTween(res?.total ?? 0);
  const show = (r: RuleResult) => {
    setRes(r);
    setRuns((n) => n + 1);
  };

  // On a phone the answer lands below the chips, off screen, so bring it up as soon as it's asked for (the
  // "working" card shows first) and again when it arrives: a tap should visibly do something.
  useEffect(() => {
    const el = out.current;
    if (!asks || !el) return;
    const r = el.getBoundingClientRect();
    if (r.top >= 0 && (r.bottom <= innerHeight || r.top < innerHeight * 0.3)) return;
    el.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }, [asks, res, err]);

  async function run(text: string) {
    const r = text.trim();
    setAsks((n) => n + 1);
    if (r.length < 3) { setErr("Write a rule first, or tap an example."); return; }
    setErr(null);
    // Drop the phone keyboard so the answer has the screen.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const cached = examples[r];
    if (cached) { show(cached); return; }
    setBusy(true);
    try {
      const resp = await fetch("/api/rule", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ rule: r }) });
      const body = await resp.json();
      if (!resp.ok) throw new Error(body.error ?? "The replay failed.");
      show(body as RuleResult);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "The replay failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rulebox">
      <form className="prompt glass" onSubmit={(e) => { e.preventDefault(); run(rule); }}>
        <label htmlFor="rule" className="sr-only">Your rule, in plain words</label>
        {/* A text area that grows with the rule, so a long rule stays readable; Enter replays, Shift+Enter breaks the line. */}
        <textarea id="rule" value={rule} maxLength={300} rows={1} placeholder="Write your rule, e.g. only HBAR/USDC, never tighter than ±5%" autoComplete="off"
          onChange={(e) => setRule(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); run(rule); } }} />
        <button className="go" disabled={busy}>{busy ? "Replaying" : "Replay 15 days"}</button>
      </form>
      {/* The examples change only when asked: chips that swap on their own move under a finger about to tap. */}
      <div className="chips" key={set}>
        {EXAMPLE_RULES[set].map((ex, i) => (
          <button key={ex} type="button" className="chip glass" style={{ ["--i" as string]: i }} onClick={() => { setRule(ex); run(ex); }}>{ex}</button>
        ))}
        <button type="button" className="chip chip-more" style={{ ["--i" as string]: EXAMPLE_RULES[set].length }} onClick={() => setSet((s) => (s + 1) % EXAMPLE_RULES.length)}>
          More examples
        </button>
      </div>
      <p className="rule-note">Replays your rule on 15 days of real mainnet swaps, Nov 19 to Dec 4. No wallet, nothing moves.</p>

      {(res || err || busy) && (
        <div ref={out} className={`result glass ${busy ? "is-busy" : ""}`} aria-live="polite">
          {busy && <p className="result-wait"><span className="dot" aria-hidden="true" /> Reading your rule, then replaying 360 hours of real swaps under it. About 5 seconds.</p>}
          {err && <p className="result-err">{err}</p>}
          {res && (
            <>
              <p className="result-read">
                <span className="tag">{res.readBy === "claude" ? "Read by Claude" : "Read without AI"}</span> {res.understood}
              </p>
              {res.ignored.length > 0 && <p className="result-ignored">Can't do: {res.ignored.join("; ")}</p>}
              <div className="result-main">
                <div>
                  <p className="result-num">{money(total)}</p>
                  <p className="result-sub">per $1,000 over holding, Nov 19 to Dec 4. The default rule made {money(res.baseline)}.</p>
                </div>
                <Spark path={res.path} base={base} run={runs} />
              </div>
              <p className="result-where">
                {res.moves} move{res.moves === 1 ? "" : "s"} · {res.hoursByPool.map((h) => `${h.name} ${h.hours} h`).join(" · ")}
              </p>
              <p className="result-now"><span className="k">Dec 4, under your rule</span> {res.now.reason}</p>
              {res.log.length > 0 && (
                <ol className="result-log">
                  {res.log.slice(0, 3).map((l) => (
                    <li key={l.t}><span className="k">{when(l.t)}</span> {l.reason}</li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
