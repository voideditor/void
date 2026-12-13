import { ListChecks, MessageSquare } from "lucide-react";
import type { ReactNode } from "react";
import type { ChatMode } from "../shared/types";
import { Segmented } from "./ui/Segmented";

const MODES = [
  { value: "legacy", label: "Chat", icon: <MessageSquare size={14} /> },
  { value: "spec", label: "Spec", icon: <ListChecks size={14} /> },
] satisfies { value: ChatMode; label: string; icon: ReactNode }[];

/**
 * A chat's mode, under its input box at its left (docs/design.md, A task): a switch of its two, Chat (a conversation) and
 * Spec (the chat as a spec, its items), the one it's in picked; the other picked, shown at once, then saved.
 */
export function ModeSwitch({ spec, onChange }: { spec: boolean; onChange: ((mode: ChatMode) => void) | undefined }) {
  // None for a chat that has no mode of its own (a side chat's).
  if (!onChange) return null;
  return <Segmented label="Mode" className="mode-switch" named value={spec ? "spec" : "legacy"} segments={MODES} onChange={onChange} />;
}
