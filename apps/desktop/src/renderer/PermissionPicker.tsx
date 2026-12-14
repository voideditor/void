import { Picker } from "./Picker";
import { setAutoApprove, useAiSettings } from "./queries";

const OPTIONS = [
  { value: "ask", label: "Ask" },
  { value: "full", label: "Full access" },
];

/** Whether commands and file changes wait for the user's OK (Settings › Configurations' setting, for replies under way too); hidden with no model. */
export function PermissionPicker() {
  const settings = useAiSettings();
  if (!settings?.models.length) return null;
  return <Picker label="Permissions" value={settings.autoApprove ? "full" : "ask"} options={OPTIONS} onChange={(value) => setAutoApprove(value === "full")} align="end" />;
}
