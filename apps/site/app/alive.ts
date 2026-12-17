"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * A card that comes to life (team-features.tsx, review-demo.tsx): gray and still till then; on a screen with a pointer, while
 * it's pointed at; on a touch screen, from when a tenth of it's in view (as the walkthroughs, walkthrough.ts). Each time it
 * comes to life its beats (ms from then) happen in order, once, and `beat` counts those that have; back to none when it's
 * left, its parts easing back (their CSS). With reduced motion, all of them at once.
 */
export function useBeats(ref: RefObject<HTMLElement | null>, times: readonly number[]) {
  const [alive, setAlive] = useState(false);
  const [beat, setBeat] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (matchMedia("(hover: hover)").matches) {
      const on = () => setAlive(true);
      const off = () => setAlive(false);
      el.addEventListener("pointerenter", on);
      el.addEventListener("pointerleave", off);
      return () => {
        el.removeEventListener("pointerenter", on);
        el.removeEventListener("pointerleave", off);
      };
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry && entry.intersectionRatio >= 0.1) setAlive(true);
      },
      { threshold: [0, 0.1] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  useEffect(() => {
    if (!alive) {
      setBeat(0);
      return;
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setBeat(times.length);
      return;
    }
    const timers = times.map((at, i) => setTimeout(() => setBeat(i + 1), at));
    return () => timers.forEach(clearTimeout);
  }, [alive, times]);
  return { alive, beat };
}
