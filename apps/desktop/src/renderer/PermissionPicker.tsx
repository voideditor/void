import { Picker } from "./Picker";
import { setAutoApprove, useAiSettings } from "./queries";

/** Whether commands and file changes wait for the user's OK, as the input box's picker and Settings › Toggles' Permissions say it. */
export const PERMISSIONS = [
  { value: "ask", label: "Ask" },
  { value: "full", label: "Full access" },
];

/**
 * Whether commands and file changes wait for the user's OK: a chat's own (`value`, `onChange`: for its reply under way too),
 * else the latest new tasks start with (the task box's, as Settings › Toggles' is); hidden with no model.
 */
export function PermissionPicker({ value, onChange = setAutoApprove }: { value?: boolean | undefined; onChange?: (on: boolean) => void }) {
  const settings = useAiSettings();
  if (!settings?.models.length) return null;
  const on = value ?? settings.autoApprove;
  return <Picker label="Permissions" value={on ? "full" : "ask"} options={PERMISSIONS} onChange={(picked) => onChange(picked === "full")} align="end" />;
}
