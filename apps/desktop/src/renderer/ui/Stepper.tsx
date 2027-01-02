import { ChevronDown, ChevronUp } from "lucide-react";
import { useState } from "react";

/**
 * A number in a small field with arrows at its right (docs/design.md, Stepper): its digits typed (kept while they're not one
 * yet), ↑ ↓ or an arrow clicked one on, held at its ends (`round`: round them instead, as a minute past the hour goes round
 * the hour). The arrows are the pointer's alone: the keys are the field's own.
 */
export function Stepper({ value, range, label, round = false, onValue }: { value: number; range: [number, number]; label: string; round?: boolean; onValue: (value: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const [least, most] = range;
  const step = (by: number) => {
    setTyped(null);
    const next = value + by;
    if (round && next > most) return onValue(least);
    if (round && next < least) return onValue(most);
    onValue(Math.min(most, Math.max(least, next)));
  };
  return (
    <span className="stepper">
      <input
        className="stepper-input"
        role="spinbutton"
        aria-label={label}
        aria-valuenow={value}
        aria-valuemin={least}
        aria-valuemax={most}
        inputMode="numeric"
        value={typed ?? String(value)}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(-2);
          setTyped(digits);
          if (digits !== "" && Number(digits) >= least && Number(digits) <= most) onValue(Number(digits));
        }}
        onBlur={() => setTyped(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
          e.preventDefault();
          step(e.key === "ArrowUp" ? 1 : -1);
        }}
      />
      <span className="stepper-arrows" aria-hidden>
        <button type="button" tabIndex={-1} disabled={!round && value >= most} onClick={() => step(1)}>
          <ChevronUp size={10} />
        </button>
        <button type="button" tabIndex={-1} disabled={!round && value <= least} onClick={() => step(-1)}>
          <ChevronDown size={10} />
        </button>
      </span>
    </span>
  );
}
