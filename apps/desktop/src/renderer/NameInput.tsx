import { useEffect, useRef, type CSSProperties, type RefObject } from "react";

/**
 * Escape in `field` is its own (it puts back what's typed there): what the field's in (Settings, a dialog) stays open. Radix
 * shuts its layers on an Escape the document hears first, unless it's been handled; the window hears it before that.
 */
export function useOwnEscape(field: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const own = (e: KeyboardEvent) => {
      if (e.key === "Escape" && e.target === field.current) e.preventDefault();
    };
    window.addEventListener("keydown", own, true);
    return () => window.removeEventListener("keydown", own, true);
  }, [field]);
}

/** A name typed in place: Enter or clicking away saves, Escape cancels. `onDone`: null when cancelled, emptied or unchanged. */
export function NameInput({ value, className, label, placeholder, style, onDone }: { value: string; className: string; label: string; placeholder?: string; style?: CSSProperties; onDone: (next: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const finished = useRef(false);
  useOwnEscape(input);
  const finish = (raw: string | null) => {
    if (finished.current) return;
    finished.current = true;
    const next = raw?.replace(/\s+/g, " ").trim();
    onDone(next && next !== value ? next : null);
  };
  // A frame later: from a menu, the closing menu still traps the focus, would pull it back, and that blur would end it at once.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <input
      ref={input}
      className={className}
      style={style}
      aria-label={label}
      placeholder={placeholder}
      defaultValue={value}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value);
        else if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value)}
    />
  );
}
