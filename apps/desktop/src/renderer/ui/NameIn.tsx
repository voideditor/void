import { useState } from "react";
import { useShown } from "../kept";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/** Crossfade a new title over the previous one only while the same task is on screen. */
export function NameIn({ id, text, className, onDoubleClick }: { id: string; text: string; className: string; onDoubleClick?: () => void }) {
  const visible = useShown();
  const [name, setName] = useState({ id, text, visible, previous: null as string | null });
  if (name.id !== id || name.text !== text || name.visible !== visible) {
    const fade = name.id === id && name.text !== text && name.visible && visible && !reducedMotion.matches;
    setName({ id, text, visible, previous: fade ? name.text : null });
  }

  if (name.previous === null) return <span className={className} onDoubleClick={onDoubleClick}>{text}</span>;
  return (
    <span key={text} onDoubleClick={onDoubleClick} className={`${className} name-crossfade`}>
      <span className="name-out" aria-hidden="true">{name.previous}</span>
      <span className="name-in" onAnimationEnd={() => setName({ id, text, visible, previous: null })}>{text}</span>
    </span>
  );
}
