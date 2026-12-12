import { X } from "lucide-react";
import type { ReactElement } from "react";

/**
 * A list's search (docs/design.md, Field): its field (`.command-input`, a cmdk list's or a plain one), and inside it at its
 * right an ×: Cancel, where the search closes its list (a provider's), or Clear, while something's typed (the plugins').
 */
export function SearchField({ children, close }: { children: ReactElement; close: { label: string; onClick: () => void } | null }) {
  return (
    <div className="command-search">
      {children}
      {close && (
        <button type="button" className="icon-button small" aria-label={close.label} onClick={close.onClick}>
          <X size={12} />
        </button>
      )}
    </div>
  );
}
