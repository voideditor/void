import clsx from "clsx";
import { useState, type AnimationEvent } from "react";
import { useShown } from "../kept";

/** Whether this computer asks for less motion: then a name's just replaced. */
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * A task's name where it shows (its row, its page's title, its bot's runs): changed while it's shown, the same task's (named
 * by the model a moment after it's made, renamed elsewhere), it's swapped in place (.name-swap: the old one fading out as the
 * new one fades in, till the old one's gone); shown first, another task's, or changed while it was kept out of sight, it's
 * just there. What was last seen kept while rendering, React's way to follow a prop's change: no effect, no timer.
 */
export function NameIn({ id, text, className }: { id: string; text: string; className: string }) {
  const shown = useShown();
  const [last, setLast] = useState({ id, text, shown });
  const [was, setWas] = useState<string | null>(null);
  if (last.id !== id || last.text !== text || last.shown !== shown) {
    setLast({ id, text, shown });
    setWas(last.id === id && last.text !== text && last.shown && shown && !still.matches ? last.text : null);
  }
  if (was === null) return <span className={className}>{text}</span>;
  const gone = (e: AnimationEvent) => e.animationName === "name-out" && setWas(null);
  return (
    <span className={clsx(className, "name-swap")} onAnimationEnd={gone}>
      <span key={`was ${was}`} className="name-was" aria-hidden>
        {was}
      </span>
      <span key={`now ${text}`} className="name-now">
        {text}
      </span>
    </span>
  );
}
