import { X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

/** What's typed as the values it names: a comma or a space between them. */
const valuesIn = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/**
 * A few short values in one field (docs/design.md, Chips: a rule's branches, its files' globs), each a chip with a × that takes
 * it off; one more typed after them, made a chip by Enter, a comma or a space, or as the field's left (its menu shut too: gone
 * with no blur, so kept as it goes). Backspace in an empty field takes the last off (the keys' way: a chip's × is the pointer's).
 * `label` names the field.
 */
export function Chips({ label, placeholder, value, onValue }: { label: string; placeholder: string; value: readonly string[]; onValue: (value: string[]) => void }) {
  const [typed, setTyped] = useState("");
  const field = useRef<HTMLInputElement>(null);
  /** `text`'s values after the ones there are, each once. */
  const add = (text: string) => {
    const next = [...new Set([...value, ...valuesIn(text)])];
    if (next.length !== value.length) onValue(next);
  };
  const keep = () => {
    add(typed);
    setTyped("");
  };
  const latest = useRef(() => add(typed));
  useEffect(() => {
    latest.current = () => add(typed);
  });
  useEffect(() => () => latest.current(), []);
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") keep();
    if (e.key === "Backspace" && typed === "" && value.length > 0) onValue(value.slice(0, -1));
  };
  return (
    // A click on its room, not on a chip: the field's.
    <div className="chips" onPointerDown={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); field.current?.focus(); } }}>
      {value.map((one) => (
        <span key={one} className="chip">
          <span className="chip-label">{one}</span>
          <button type="button" className="chip-remove" tabIndex={-1} aria-label={`Remove ${one}`} onClick={() => onValue(value.filter((v) => v !== one))}>
            <X size={10} />
          </button>
        </span>
      ))}
      <input
        ref={field}
        className="chips-input"
        aria-label={label}
        placeholder={value.length > 0 ? "" : placeholder}
        spellCheck={false}
        value={typed}
        onChange={(e) => {
          // One ended by a comma or a space is a chip already; what's after it is still typed.
          const text = e.target.value;
          const ended = /[\s,]/.test(text);
          const parts = text.split(/[\s,]+/);
          if (ended) add(parts.slice(0, -1).join(" "));
          setTyped(ended ? parts.at(-1) ?? "" : text);
        }}
        onBlur={keep}
        onKeyDown={keys}
      />
    </div>
  );
}
