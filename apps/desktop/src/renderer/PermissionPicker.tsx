import { Picker } from "./Picker";
import { setAutoApprove, useAiSettings } from "./queries";

/** Whether commands and file changes wait for the user's OK, as the input box's picker and Settings › Toggles' Permissions say it. */
export const PERMISSIONS = [
  { value: "ask", label: "Ask" },
  { value: "full", label: "Full access" },
];

/** Whether commands and file changes wait for the user's OK (Settings › Toggles' setting, for replies under way too); hidden with no model. */
export function PermissionPicker() {
  const settings = useAiSettings();
  if (!settings?.models.length) return null;
  return <Picker label="Permissions" value={settings.autoApprove ? "full" : "ask"} options={PERMISSIONS} onChange={(value) => setAutoApprove(value === "full")} align="end" />;
}
