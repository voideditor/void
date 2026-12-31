import clsx from "clsx";
import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Tip } from "../Tip";
import { showError } from "./ErrorPopups";

/**
 * A value to copy (a team's invite link), as shadcn's input group with a copy button has it: in a field, cut short at its
 * end, Copy inside it at its right. A click on the field or on Copy copies it, nothing picked out: Copy a check and
 * "Copied" for 1.5s, and `onCopied` told. Never dimmed or disabled: till there's a value, a click does nothing.
 */
export function CopyField({ value, label, onCopied }: { value: string | undefined; label: string; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const done = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(done);
  }, [copied]);
  const copy = () => {
    if (!value) return;
    navigator.clipboard.writeText(value).then(
      () => {
        setCopied(true);
        onCopied?.();
      },
      (err: unknown) => showError(`Couldn’t copy the ${label.toLowerCase()}`, err),
    );
  };
  return (
    <div className="copy-field">
      <input className="input" readOnly value={value ?? ""} aria-label={label} onClick={copy} onMouseDown={(event) => event.preventDefault()} />
      <Tip label={copied ? "Copied" : "Copy"}>
        <button type="button" className={clsx("icon-button small", copied && "done")} aria-label={copied ? "Copied" : `Copy ${label.toLowerCase()}`} aria-busy={!value || undefined} onClick={copy}>
          {copied ? (
            <>
              <Check size={14} />
              <span>Copied</span>
            </>
          ) : (
            <Copy size={14} />
          )}
        </button>
      </Tip>
    </div>
  );
}
