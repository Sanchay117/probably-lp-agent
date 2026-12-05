"use client";
// Motion with a reason. Each animation shows what its data means: a replay playing out over its 15 days,
// draws adding up to a probability, a total moving from one rule's result to the next. Each plays once, when
// it comes into view, and never for something already on screen when the page loads, so nothing flickers.
// While waiting, only the look changes (a clip, a bar's length, a fade); the page's text always says the real
// numbers, for readers, crawlers and anything that never scrolls. Under reduced motion, in automated browsers
// and without JavaScript, everything simply shows its final state.
import { createElement, useEffect, useRef, useState, type HTMLAttributes, type RefObject } from "react";

// Reduced motion, or an automated browser (screenshot services, link previews, test runs), which captures
// whatever is on the page at once and should get the finished state, not a chart waiting to play.
export const reduced = () =>
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ||
  (typeof navigator !== "undefined" && navigator.webdriver === true);
export const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);
export const easeInOut = (k: number) => 0.5 - Math.cos(Math.PI * k) / 2;

export type View = "final" | "wait" | "play";

// "wait" while the element is still below the fold, "play" once `amount` of it is in view, "final" if it was
// already on screen (or above it) at load, or motion is reduced. `ready` lets a component start watching only
// once the element exists.
export function useOnView(ref: RefObject<Element | null>, amount = 0.3, ready = true): View {
  const [view, setView] = useState<View>("final");
  useEffect(() => {
    const el = ref.current;
    if (!ready || !el || reduced() || typeof IntersectionObserver === "undefined") return;
    if (el.getBoundingClientRect().top < innerHeight * 0.9) return;
    setView("wait");
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        setView("play");
        io.disconnect();
      },
      { threshold: amount },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [ref, amount, ready]);
  return view;
}

// 0 while waiting, 0 to 1 over `dur` ms once playing, 1 otherwise.
export function useProgress(view: View, dur: number, ease = easeOut): number {
  const [p, setP] = useState(0);
  useEffect(() => {
    if (view !== "play") return;
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      // A frame's timestamp can be a little before t0, so clamp at both ends.
      const k = Math.min(1, Math.max(0, (now - t0) / dur));
      setP(ease(k));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [view, dur, ease]);
  return view === "final" ? 1 : view === "wait" ? 0 : p;
}

// A number that glides from its last value to a new one (the rule box's result, rule after rule).
export function useTween(value: number, dur = 700): number {
  const [shown, setShown] = useState(value);
  const onScreen = useRef(value); // where the number is now, so a new value mid-glide starts from there
  useEffect(() => {
    const start = onScreen.current;
    if (start === value || reduced()) {
      onScreen.current = value;
      setShown(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0) / dur));
      onScreen.current = start + (value - start) * easeOut(k);
      setShown(onScreen.current);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, dur]);
  return shown;
}

// For server-rendered blocks: renders `as` with data-view="final|wait|play" for CSS to animate.
export function InView({ as = "div", amount = 0.3, ...props }: { as?: string; amount?: number } & HTMLAttributes<HTMLElement>) {
  const ref = useRef<HTMLElement>(null);
  const view = useOnView(ref, amount);
  return createElement(as, { ...props, ref, "data-view": view });
}
