import clsx from "clsx";
import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Tip } from "../Tip";
import { showError } from "./ErrorPopups";

/**
 * A value to copy (a team's invite link), as shadcn's input group with a copy button has it: in a field, cut short at its
 * end, Copy inside it at its right. A click on the field or on Copy copies it: its words picked out, Copy a check and
 * "Copied" for 1.5s.
 */
export function CopyField({ value, label }: { value: string | undefined; label: string }) {
  const [copied, setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!copied) return;
    const done = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(done);
  }, [copied]);
  const copy = () => {
    if (!value) return;
    field.current?.select();
    navigator.clipboard.writeText(value).then(
      () => setCopied(true),
      (err: unknown) => showError(`Couldn’t copy the ${label.toLowerCase()}`, err),
    );
  };
  return (
    <div className="copy-field">
      <input ref={field} className="input" readOnly value={value ?? ""} aria-label={label} onClick={copy} />
      <Tip label={copied ? "Copied" : "Copy"}>
        <button type="button" className={clsx("icon-button small", copied && "done")} aria-label={copied ? "Copied" : `Copy ${label.toLowerCase()}`} disabled={!value} onClick={copy}>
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
