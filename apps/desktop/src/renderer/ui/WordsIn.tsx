import clsx from "clsx";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useShown } from "../kept";

declare module "react" {
  interface CSSProperties {
    /** WordsIn's crossfade: NameIn's, in its own time, from how far in it is. */
    "--name-fade"?: string;
    "--since"?: string;
  }
}

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

type State<T> = { now: T; before: T | null; at: number };
/** What a line says, held (useHeld): `now`, since `at`; and what it said before, fading out till `faded(at)`. */
export type Held<T> = State<T> & { faded: (at: number) => void };

/** The same in each field. */
function same(a: object, b: object): boolean {
  const theirs = new Map(Object.entries(b));
  return Object.keys(a).length === theirs.size && Object.entries(a).every(([key, value]) => Object.is(value, theirs.get(key)));
}

const after = <T extends object>(held: State<T>, now: T, fades: boolean): State<T> => ({ now, before: fades ? held.now : null, at: performance.now() });

/**
 * `now`, kept `hold` ms at least from when it's put on the page before what comes next is said (a moment on, if it's been
 * longer): what's latest then, what came between never; with `holds` false (what it says is settled), at once. Each is made
 * as the page renders it, not as it fell due: a page busy a moment holds it, and starts its crossfade, from when it's there.
 * With what it said before while that crossfades (WordsIn), where that's seen: not in a view kept out of sight, nor with
 * reduced motion.
 */
export function useHeld<T extends object>(now: T, hold: number, holds = true): Held<T> {
  const fades = useShown() && !reducedMotion.matches;
  const [held, setHeld] = useState<State<T>>(() => ({ now, before: null, at: performance.now() }));
  // The `at` whose hold is up, and when what it says was put on the page (its hold counts from then).
  const [up, setUp] = useState<number | null>(null);
  const shown = useRef(held.at);
  const due = !same(held.now, now);
  if (due && (!holds || up === held.at)) setHeld((h) => after(h, now, fades));
  // Out of sight (or with reduced motion) a crossfade never ends: let it go, so the line shown again is just its words.
  else if (!fades && held.before !== null) setHeld((h) => ({ ...h, before: null }));
  useLayoutEffect(() => {
    shown.current = performance.now();
  }, [held.at]);
  useEffect(() => {
    if (!due || !holds) return;
    const timer = setTimeout(() => setUp(held.at), shown.current + hold - performance.now());
    return () => clearTimeout(timer);
  }, [due, holds, held.at, hold]);
  const faded = useCallback((at: number) => setHeld((h) => (h.at === at ? { ...h, before: null } : h)), []);
  return { ...held, before: fades ? held.before : null, faded };
}

/**
 * A line's words, as useHeld holds them (keyed by `at`): the new crossfading over the old in `fade` ms, as a session's name
 * does (NameIn), while the line's width glides from the old words' to the new's, so what's after them on it slides, never
 * jumps. The old are drawn alone (`data-was`: its ::before), so the line's text, read or copied, is only ever what it says.
 * Drawn again partway (a call's line becoming its run's), it carries on where it was.
 */
export function WordsIn({ words, before, at, fade, className, onFaded }: { words: string; before: string | null; at: number; fade: number; className: string; onFaded: (at: number) => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const [since] = useState(() => performance.now() - at);
  useLayoutEffect(() => {
    if (!box.current || before === null) return;
    // The old words lie over the line, out of its flow, as wide as they were; the new ones alone are as wide as it is now.
    const from = parseFloat(getComputedStyle(box.current, "::before").width);
    const to = box.current.getBoundingClientRect().width;
    if (Number.isNaN(from) || Math.abs(to - from) < 1) return;
    const glide = box.current.animate({ width: [`${from}px`, `${to}px`] }, { duration: fade, delay: -since, easing: "ease-in-out" });
    return () => glide.cancel();
  }, [before, fade, since]);
  if (before === null) return <span className={className}>{words}</span>;
  return (
    <span ref={box} className={clsx(className, "name-crossfade words-in")} data-was={before} style={{ "--name-fade": `${fade}ms`, "--since": `${-since}ms` }}>
      <span className="name-in" onAnimationEnd={() => onFaded(at)}>{words}</span>
    </span>
  );
}
