import clsx from "clsx";
import { Plus, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

/** What's typed as the values it names: a comma or a space between them. */
const valuesIn = (text: string) => text.split(/[\s,]+/).filter(Boolean);

/**
 * A few short values in one field (docs/design.md, Chips: a rule's branches, its files' globs), each a chip with a × that takes
 * it off; one more typed after them, made a chip by Enter, a comma or a space, or as the field's left (its menu shut too: gone
 * with no blur, so kept as it goes). Backspace in an empty field takes the last off (the keys' way: a chip's × is the pointer's).
 * `label` names the field. `suggest`: the value most would type (a project's main branch), offered at the field's end while it's empty: a
 * click adds it. `all`: what none means, said as a chip that's there while there are none (Branches' All branches: Mathew's calls, Dec 31,
 * "all should come pre-selected ... and if something is added then it all gets removed"; Jan 1, All branches): faded, with no ×, so it's
 * never taken for a value, and nothing takes it off but a value added.
 */
export function Chips({ label, placeholder, value, suggest, all, onValue }: { label: string; placeholder: string; value: readonly string[]; suggest?: string | null | undefined; all?: string; onValue: (value: string[]) => void }) {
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
  // What it offers, while it has none and nothing's typed; with none, it keeps to one line (ui.css), so the first key typed moves nothing.
  const offered = suggest && value.length === 0 && typed === "" ? suggest : null;
  return (
    // A click on its room, not on a chip (All branches' is its room's: nothing to do to it): the field's.
    <div className={clsx("chips", value.length === 0 && "none")} onPointerDown={(e) => { if (e.target === e.currentTarget || (e.target instanceof Element && e.target.closest(".chip-all"))) { e.preventDefault(); field.current?.focus(); } }}>
      {all && value.length === 0 && (
        <span className="chip chip-all">
          <span className="chip-label">{all}</span>
        </span>
      )}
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
        // Beside All branches, what to type is said only as it's typed in, and only with nothing offered: All branches and the offer say
        // it, and there'd be no room for it whole.
        className={clsx("chips-input", all && "hint")}
        aria-label={label}
        placeholder={value.length > 0 || offered ? "" : placeholder}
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
      {offered && (
        <button type="button" className="chip suggested" aria-label={`Add ${offered}`} onClick={() => onValue([offered])}>
          <Plus size={10} />
          <span className="chip-label">{offered}</span>
        </button>
      )}
    </div>
  );
}
