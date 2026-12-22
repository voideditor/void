"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";

/**
 * How much of a walkthrough is in view when it starts: a tenth, so it's already under way by the time it's scrolled to, not
 * waiting there for its first step.
 */
const START = 0.1;

/** A moment of a walkthrough, in milliseconds from its start: what changes then. */
export interface Step<F> {
  at: number;
  apply(frame: F): void;
}

/** A walkthrough's steps, put down as it goes: each `at` a time, or `after` the one before. */
export class Script<F> {
  steps: Step<F>[] = [];
  time = 0;
  at(time: number, apply: (frame: F) => void) {
    this.steps.push({ at: time, apply });
    return time;
  }
  after(ms: number, apply: (frame: F) => void) {
    this.time += ms;
    return this.at(this.time, apply);
  }
  /** In order of time; those at the same time in the order they were put down. */
  sorted() {
    return [...this.steps].sort((a, b) => a.at - b.at);
  }
}

/** Where a walkthrough stops: every step of it applied to where it starts. */
export function ending<F>(start: F, steps: Step<F>[], copy: (frame: F) => F): F {
  const frame = copy(start);
  for (const step of [...steps].sort((a, b) => a.at - b.at)) step.apply(frame);
  return frame;
}

interface Options<F> {
  start: F;
  end: F;
  steps: () => Step<F>[];
  copy: (frame: F) => F;
  /** The first visit opens on this frame. Replay still shows the steps leading up to it. */
  firstPlayFrom: (frame: F) => boolean;
  /** Each new frame, before it's shown, with the one shown (to note where something was, to move it from there). */
  before?: (next: F, shown: F) => void;
  /** On a phone, kept as tall as at its end while it plays, so the page doesn't move as it fills. */
  keepHeight?: boolean;
}

/**
 * Render the end for reduced motion and without scripts. Otherwise hold the opening frame until a tenth of the
 * walkthrough is in view, then play, pausing while out of view. `live` enables transitions two frames after the
 * reset so the jump from the end to the opening frame isn't animated.
 */
export function useWalkthrough<F>(ref: RefObject<HTMLElement | null>, options: Options<F>) {
  const [frame, setFrame] = useState(options.end);
  const [live, setLive] = useState(false);
  const [ended, setEnded] = useState(false);
  const [run, setRun] = useState(0);
  const latest = useRef(options);
  latest.current = options;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { start, steps: script, copy, firstPlayFrom, keepHeight } = latest.current;
    const steps = script();
    const phone = keepHeight && matchMedia("(max-width: 680px)").matches;
    if (phone) el.style.height = `${el.offsetHeight}px`;
    let shown = copy(start);
    let next = 0;
    let clock = 0;
    // Seek before paint, without capturing a composer position or animating the skipped send.
    if (run === 0) {
      for (const step of steps) {
        step.apply(shown);
        clock = step.at;
        next++;
        if (firstPlayFrom(shown)) break;
      }
    }
    let last = 0;
    let raf = 0;
    let running = false;
    // Played again: at once, as it's in view (its button was just pressed).
    let started = run > 0;
    setEnded(next === steps.length);
    setLive(false);
    setFrame(shown);
    let begin = requestAnimationFrame(() => (begin = requestAnimationFrame(() => setLive(true))));

    const tick = (now: number) => {
      // Time goes on only while it plays, a frame's worth at most at a time.
      clock += Math.min(now - last, 50);
      last = now;
      const step = steps[next];
      if (step && step.at <= clock) {
        const frame = copy(shown);
        for (let due = steps[next]; due && due.at <= clock; due = steps[++next]) due.apply(frame);
        latest.current.before?.(frame, shown);
        shown = frame;
        setFrame(frame);
      }
      if (next < steps.length) raf = requestAnimationFrame(tick);
      else {
        running = false;
        if (phone) el.style.height = "";
        setEnded(true);
      }
    };
    const play = () => {
      if (running || next >= steps.length) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const pause = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.intersectionRatio >= START) started = true;
        if (started && entry.isIntersecting) play();
        else pause();
      },
      { threshold: [0, START] },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(begin);
      cancelAnimationFrame(raf);
      el.style.height = "";
    };
  }, [ref, run]);

  return { frame, live, ended, replay: () => setRun((n) => n + 1) };
}

/** A screen rectangle in the element's own pixels (the same, unless something scales the element). */
export function within(el: HTMLElement, rect: DOMRect) {
  const box = el.getBoundingClientRect();
  const scale = box.width / el.offsetWidth || 1;
  return { x: (rect.left - box.left) / scale, y: (rect.top - box.top) / scale, width: rect.width / scale, height: rect.height / scale, scale };
}

/**
 * What's just been sent from an input box, in `win` (the app's window): its words (`text`, in their place) moving up from
 * where they were in the box as it was sent (`from`, on the screen) into their place, or what they're in (`carrier`, a
 * board's row) carrying them there; what's with them there (`parts`) showing as they get there. Its move, to know when
 * it's done.
 */
export function rise(win: HTMLElement, from: DOMRect, text: HTMLElement, parts: Iterable<Element>, carrier: HTMLElement = text) {
  const to = text.getBoundingClientRect();
  const { scale } = within(win, to);
  const timing = { duration: 650, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" };
  for (const part of parts) part.animate([{ opacity: 0 }, { opacity: 0, offset: 0.55 }, { opacity: 1 }], timing);
  return carrier.animate([{ transform: `translate(${(from.left - to.left) / scale}px, ${(from.top - to.top) / scale}px)` }, { transform: "none" }], timing);
}

/**
 * Playback of a scene drawn for a moment of it (`draw`, ms from its start): its start (drawn at once), then each frame up to
 * `end`, once a tenth of it's in view, paused while it's out of view; with reduced motion, left as it's rendered (its end). Once
 * it's played to its end, `ended`, and `replay` plays it again. (Self-steering's stars, stars.tsx; Built for swarms' race, worktree-race.tsx.)
 */
export function usePlayback(ref: RefObject<HTMLElement | null>, end: number, draw: (t: number) => void) {
  const [ended, setEnded] = useState(false);
  const [run, setRun] = useState(0);
  const latest = useRef(draw);
  latest.current = draw;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let t = 0;
    let last = 0;
    let raf = 0;
    let running = false;
    let started = run > 0;
    setEnded(false);
    // Back to its start with nothing animating there: what's taken, untaken at once.
    el.classList.add("resetting");
    latest.current(0);
    let settle = requestAnimationFrame(() => (settle = requestAnimationFrame(() => el.classList.remove("resetting"))));
    const tick = (now: number) => {
      t = Math.min(end, t + Math.min(now - last, 50));
      last = now;
      latest.current(t);
      if (t < end) raf = requestAnimationFrame(tick);
      else {
        running = false;
        setEnded(true);
      }
    };
    const play = () => {
      if (running || t >= end) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };
    const pause = () => {
      running = false;
      cancelAnimationFrame(raf);
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.intersectionRatio >= START) started = true;
        if (started && entry.isIntersecting) play();
        else pause();
      },
      { threshold: [0, START] },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(settle);
    };
  }, [ref, end, run]);
  return { ended, replay: () => setRun((n) => n + 1) };
}
