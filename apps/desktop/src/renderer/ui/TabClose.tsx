import { X } from "lucide-react";
import { Tip } from "../Tip";

/** A tab's × appears only on hover. Give the keyboard the action's name at the same spot. A tab that can't close has none (ChatTabs.tsx). */
export function TabClose({ kind, label, onClose }: { kind: "main" | "side" | "file"; label: string; onClose: () => void }) {
  const action = `Close ${label}`;
  return (
    <Tip label={action} side="bottom" keyboardOnly>
      <button type="button" className={`${kind}-tab-close`} aria-label={action} onClick={onClose}>
        <X size={12} />
      </button>
    </Tip>
  );
}
