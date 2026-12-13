import { ListChecks, MessageSquare } from "lucide-react";
import type { ChatMode } from "../shared/types";

/**
 * A chat's mode, under its input box at its left (docs/design.md, A task): Specification Mode (the chat as a spec, its items)
 * or Chat Mode (a conversation); clicked, the other, shown at once, then saved.
 */
export function ModePill({ spec, onChange }: { spec: boolean; onChange: ((mode: ChatMode) => void) | undefined }) {
  // None for a chat that has no mode of its own (a side chat's).
  if (!onChange) return null;
  return (
    <button type="button" className="pill mode-pill" onClick={() => onChange(spec ? "legacy" : "spec")}>
      {spec ? <ListChecks size={14} /> : <MessageSquare size={14} />}
      <span className="pill-label">{spec ? "Specification Mode" : "Chat Mode"}</span>
    </button>
  );
}
