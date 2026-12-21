import { hashKey, useMutation, useQueries } from "@tanstack/react-query";
import type { MemoryScope, MemorySettings } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import { queryClient, useAiSettings, useDrawnWithChanges } from "../queries";
import { showError, useErrorPopup } from "../ui/ErrorPopups";
import { memoryQuery, Setting } from "./ProjectSettings";

const automatic = "Automatic memories";
const model = "Memory model";
const saveLabel = (enabled: boolean) => enabled ? "Save" : "Don’t save";
const inherit = (label: string) => ({ value: "global", label: `Use global (${label})` });
const session = { value: "session", label: "Session model" };
/** A project with no team or repository has no scope. It must never edit the global defaults. */
type Target = "global" | MemoryScope | null;

/** Project settings inherit each choice independently. An explicit Session model overrides a global model. */
function useMemorySettings(target: Target) {
  const scope = target === "global" ? null : target;
  const here = memoryQuery(scope);
  const queries = target === null ? [] : [here];
  if (scope) queries.push(memoryQuery(null));
  const [current, global] = useQueries({ queries });
  useDrawnWithChanges(here.queryKey);
  const error = current?.error ?? global?.error;
  useErrorPopup(error, "Couldn’t read memory settings", () => void queryClient.invalidateQueries({ queryKey: ["memory-settings"] }));
  // A model change checks the provider before it saves. Keep a second click from overtaking it.
  const save = useMutation({
    scope: { id: hashKey(here.queryKey) },
    mutationKey: here.queryKey,
    mutationFn: (next: MemorySettings) => api.setMemorySettings(scope, next),
    onError: (err) => {
      showError("Couldn’t save memory settings", err);
      if (queryClient.isMutating({ mutationKey: here.queryKey }) === 1) void queryClient.invalidateQueries({ queryKey: here.queryKey });
    },
  });
  const change = (next: MemorySettings) => {
    if (target === null) return;
    queryClient.setQueryData(here.queryKey, next);
    save.mutate(next);
  };
  const ready = !!current?.data && (!scope || !!global?.data);
  return { defaults: global?.data, current: current?.data ?? {}, ready, change, error };
}

/** Keep a disconnected model visible so the user can reconnect it or choose another. */
function useModels(current: string | null | undefined, defaults: MemorySettings | undefined) {
  const settings = useAiSettings();
  const groups = settings?.providers.map((p) => ({
    label: p.name,
    options: settings.models.filter((m) => m.provider === p.id).map((m) => ({ value: m.id, label: m.label })),
  })) ?? [];
  const label = (id: string) => settings?.models.find((m) => m.id === id)?.label;
  const unavailable = (id: string) => `Unavailable (${id})`;
  const options = [session];
  if (defaults) options.unshift(inherit(defaults.model ? label(defaults.model) ?? unavailable(defaults.model) : session.label));
  if (current && !label(current)) options.push({ value: current, label: unavailable(current) });
  return { options, groups };
}

/** What Automatic memories does: for the team, or (a project on no team's list) on this computer. */
function tipOf(scope: Target): string {
  if (scope === null) return "Sign in and select a team that has this GitHub repository on its project list.";
  if (scope !== "global" && scope.teamId === null) return "Save useful facts on this computer when you mark a session Done.";
  return "Save useful facts for your team when you or the main agent mark a shared session Done.";
}

/** Both choices are personal. Only the resulting project memories are shared. */
export function MemoryControls({ scope = "global" }: { scope?: Target }) {
  const { defaults, current, ready, change, error } = useMemorySettings(scope);
  const placeholder = scope === null || error ? "Unavailable" : "";
  const models = useModels(current.model, defaults);
  const local = scope === "global" ? undefined : "local";
  const tip = tipOf(scope);
  const options = [true, false].map((on) => ({ value: String(on), label: saveLabel(on) }));
  if (defaults) options.unshift(inherit(saveLabel(!!defaults.enabled)));
  const modelDisabled = !ready || !(current.enabled ?? defaults?.enabled);
  const save = current.enabled === undefined ? "global" : String(current.enabled);
  const selected = current.model === undefined ? "global" : current.model ?? session.value;
  const choose = (key: keyof MemorySettings, value: string) => {
    const next = { ...current };
    if (value === "global") delete next[key];
    else if (key === "enabled") next.enabled = value === "true";
    else next.model = value === session.value ? null : value;
    change(next);
  };
  return (
    <>
      <Setting label={automatic} scope={local} className="setting-choice" tip={tip} disabled={!ready}>
        <Picker label={automatic} value={ready ? save : ""} placeholder={placeholder} options={options} disabled={!ready} onChange={(v) => choose("enabled", v)} align="end" />
      </Setting>
      {/* Level with the row over it, not indented (the user's call, Dec 20: "dont tab out model memory, no point"). */}
      <Setting label={model} scope={local} className="setting-choice" disabled={modelDisabled}>
        <Picker label={model} value={ready ? selected : ""} placeholder={placeholder} {...models} disabled={modelDisabled} onChange={(v) => choose("model", v)} align="end" />
      </Setting>
    </>
  );
}
