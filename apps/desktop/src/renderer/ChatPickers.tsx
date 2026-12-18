import { settingsOf, type SettingsChange } from "../shared/chatSettings";
import type { Effort, Thread } from "../shared/types";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { useAiSettings } from "./queries";

/**
 * A chat's own model (its effort and fast mode in its menu) and Permissions, under its input box: picked, they change for it
 * alone, and they're its kind's latest, which a new chat of its kind starts with (shared/chatSettings.ts).
 */
export function ChatPickers({ thread, onChange, onOpenSettings }: { thread: Thread; onChange: (change: SettingsChange) => void; onOpenSettings: () => void }) {
  const ai = useAiSettings();
  const own = ai && settingsOf(thread, ai);
  const chat = { effort: own?.effort, fast: own?.fast ?? false, onEffort: (effort: Effort) => onChange({ effort }), onFast: (fast: boolean) => onChange({ fast }) };
  return (
    <>
      <ModelPicker value={own?.option?.id} chat={chat} onChange={(model) => onChange({ model })} onOpenSettings={onOpenSettings} />
      <PermissionPicker value={own?.autoApprove} onChange={(autoApprove) => onChange({ autoApprove })} />
    </>
  );
}
