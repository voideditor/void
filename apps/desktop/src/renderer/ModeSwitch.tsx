import { ListChecks, MessageSquare } from "lucide-react";
import type { ReactNode } from "react";
import type { ChatMode } from "../shared/types";
import { Segmented } from "./ui/Segmented";

const MODES = [
  { value: "legacy", label: "Chat view", icon: <MessageSquare size={14} /> },
  { value: "spec", label: "Spec view", icon: <ListChecks size={14} /> },
] satisfies { value: ChatMode; label: string; icon: ReactNode }[];

/**
 * Chat view or Spec view, each an icon named by its tooltip, the one picked on its background (docs/design.md, Segmented): a
 * chat's mode (ModeSwitch), or the one a kind of new chat starts in (Settings › Configurations).
 */
export function ModeChoice({ label, spec, onChange, className }: { label: string; spec: boolean; onChange: (mode: ChatMode) => void; className?: string }) {
  return <Segmented label={label} className={className} value={spec ? "spec" : "legacy"} segments={MODES} onChange={onChange} />;
}

/**
 * A chat's mode, under its input box at its left (docs/design.md, A task): Chat view (a conversation) or Spec view (the chat
 * as a spec, its items), the one it's in picked; the other picked, shown at once, then saved.
 */
export function ModeSwitch({ spec, onChange }: { spec: boolean; onChange: ((mode: ChatMode) => void) | undefined }) {
  // None for a chat that has no mode of its own (a side chat's).
  if (!onChange) return null;
  return <ModeChoice label="Mode" className="mode-switch" spec={spec} onChange={onChange} />;
}
