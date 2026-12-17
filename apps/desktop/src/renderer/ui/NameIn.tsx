import { useState } from "react";
import { useShown } from "../kept";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Crossfade a new title over the previous one only while the same task is on screen. */
export function NameIn({ id, text, className }: { id: string; text: string; className: string }) {
  const visible = useShown();
  const [name, setName] = useState<{ id: string; text: string; previous: string | null }>({ id, text, previous: null });
  if (name.id !== id || name.text !== text) {
    const fade = name.id === id && visible && !reducedMotion.matches;
    setName({ id, text, previous: fade ? name.text : null });
  } else if (name.previous !== null && !visible) {
    setName({ id, text, previous: null });
  }

  if (name.previous === null) return <span className={className}>{text}</span>;
  return (
    <span key={text} className={`${className} name-crossfade`}>
      <span className="name-out" aria-hidden="true">{name.previous}</span>
      <span className="name-in" onAnimationEnd={() => setName({ id, text, previous: null })}>{text}</span>
    </span>
  );
}
