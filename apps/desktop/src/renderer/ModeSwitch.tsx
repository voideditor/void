import { ListChecks, MessageSquare } from "lucide-react";
import type { ReactNode } from "react";
import type { ChatMode } from "../shared/types";
import { Picker } from "./Picker";

const MODES: Record<ChatMode, { label: string; icon: ReactNode }> = {
  legacy: { label: "Chat view", icon: <MessageSquare size={14} /> },
  spec: { label: "Spec view", icon: <ListChecks size={14} /> },
};
const OPTIONS = Object.entries(MODES).map(([value, mode]) => ({ value, ...mode }));
/** Their names alone, as Settings' dropdowns are (docs/design.md, On or off). */
const WORDS = OPTIONS.map(({ value, label }) => ({ value, label }));
const isMode = (value: string): value is ChatMode => Object.hasOwn(MODES, value);

/**
 * Chat view or Spec view, a pill of the one picked, its icon and name, its list both (docs/design.md, Pill), as the task
 * box's Makes is: a chat's mode (ModeSwitch); or, by their names alone (`words`), the one a kind of new chat starts in
 * (Settings › Toggles, its list lined up with the pill's right, `align`, as the pill's at the row's right, and saying
 * Default by the one it has at first, `byDefault`).
 */
export function ModeChoice({ label, spec, onChange, align = "start", words = false, byDefault }: { label: string; spec: boolean; onChange: (mode: ChatMode) => void; align?: "start" | "end" | undefined; words?: boolean; byDefault?: ChatMode | undefined }) {
  const mode = spec ? "spec" : "legacy";
  return <Picker label={label} icon={words ? null : MODES[mode].icon} value={mode} options={words ? WORDS : OPTIONS} onChange={(value) => isMode(value) && onChange(value)} align={align} byDefault={byDefault} />;
}

/**
 * A chat's mode, under its input box at its left (docs/design.md, A task): Chat view (a conversation) or Spec view (the chat
 * as a spec, its items); the other picked, shown at once, then saved.
 */
export function ModeSwitch({ spec, onChange }: { spec: boolean; onChange: ((mode: ChatMode) => void) | undefined }) {
  // None for a chat that has no mode of its own (a side chat's).
  if (!onChange) return null;
  return <ModeChoice label="Mode" spec={spec} onChange={onChange} />;
}
