import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { SearchEngine, TeammateMessages, Theme } from "../../shared/types";
import { defaultWorktreeMode, type WorktreeMode } from "../../shared/worktreeMode";
import { api, platform } from "../api";
import { Picker } from "../Picker";
import { useAppUpdate, useDrawnWithChanges } from "../queries";
import { showError } from "../ui/ErrorPopups";
import { Switch } from "../ui/Switch";
import { Setting } from "./ProjectSettings";
import "./Settings.css";

/** Shown changed at once, as it's clicked (useDrawnWithChanges); read again if it can't be saved. */
export function useSetting<T>(key: string, get: () => Promise<T>, set: (value: T) => Promise<T>) {
  useDrawnWithChanges([key]);
  const client = useQueryClient();
  const value = useQuery({ queryKey: [key], queryFn: get }).data;
  const change = (next: T) => {
    client.setQueryData([key], next);
    set(next).catch(() => void client.invalidateQueries({ queryKey: [key] }));
  };
  return { value, change };
}

function PickerSetting<T extends string>({ label, options, get, set }: { label: string; options: { value: T; label: string }[]; get: () => Promise<T>; set: (value: T) => Promise<T> }) {
  const { value, change } = useSetting(label, get, set);
  const pick = (next: string) => {
    const picked = options.find((option) => option.value === next);
    if (picked) change(picked.value);
  };
  return (
    <Setting label={label} className="setting-choice" disabled={!value}>
      <Picker label={label} value={value ?? ""} disabled={!value} options={options} onChange={pick} align="end" />
    </Setting>
  );
}

const THEMES: { value: Theme; label: string }[] = [{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }];
const ENGINES: { value: SearchEngine; label: string }[] = [{ value: "google", label: "Google" }, { value: "duckduckgo", label: "DuckDuckGo" }, { value: "bing", label: "Bing" }];

// Dark till one's picked (main/appearance.ts); Google (main/browser.ts).
export const AppearanceSettings = () => <PickerSetting label="Theme" options={THEMES} get={api.getTheme} set={api.setTheme} />;
export const BrowserSettings = () => <PickerSetting label="Search engine" options={ENGINES} get={api.getSearchEngine} set={api.setSearchEngine} />;

// Git's is picked at first on Windows, where Void's clones are slower than git's (the copy says so there).
const windows = defaultWorktreeMode(platform) === "git";
const MODES: { value: WorktreeMode; label: string }[] = [
  { value: "cow", label: windows ? "Void's version (slow)" : "Void's version (fast)" },
  { value: "git", label: windows ? "Git's default (fast)" : "Git's default (slow)" },
];

export const WorktreeModeSetting = () => <PickerSetting label="New worktree mode" options={MODES} get={api.getWorktreeMode} set={api.setWorktreeMode} />;

/** One of an on-or-off setting's two: its label and the value it sets. */
type Choice = { label: string; value: boolean };

/**
 * Something on or off whose row's label doesn't name what's on (While agents are running), as a dropdown of the two, each by
 * what it does (docs/design.md, On or off): `tip` saying more. Its row from the first frame, picked once it's read: nothing under it moves as it comes.
 */
function ChoiceSetting({ label, tip, query, choices, get, set }: { label: string; tip?: string; query: string; choices: [Choice, Choice]; get: () => Promise<boolean>; set: (value: boolean) => Promise<boolean> }) {
  const { value, change } = useSetting(query, get, set);
  const options = choices.map((choice) => ({ label: choice.label, value: String(choice.value) }));
  return (
    <Setting label={label} tip={tip} className="setting-choice" disabled={value === undefined}>
      <Picker label={label} value={value === undefined ? "" : String(value)} disabled={value === undefined} options={options} onChange={(next) => change(next === "true")} align="end" />
    </Setting>
  );
}

/**
 * Something on or off whose row's label names what's on (Analytics, Interrupt review bots): a switch, black and white
 * (docs/design.md, On or off; the user's call, Dec 20), `tip` saying more. Its row from the first frame, its switch seen once
 * it's read: nothing under it moves as it comes. `on`: the value its switch on sets.
 */
function SwitchSetting({ label, tip, query, on = true, get, set }: { label: string; tip?: string; query: string; on?: boolean; get: () => Promise<boolean>; set: (value: boolean) => Promise<boolean> }) {
  const { value, change } = useSetting(query, get, set);
  return (
    <Setting label={label} tip={tip} className="setting-switch">
      <Switch label={label} checked={value === undefined ? undefined : value === on} onChange={(checked) => change(checked ? on : !on)} />
    </Setting>
  );
}

/** Whether the app sends usage data (main/analytics.ts; off, its privacy mode): on at first. */
export const PrivacySettings = () => <SwitchSetting label="Analytics" query="privacy-mode" on={false} get={api.getPrivacyMode} set={api.setPrivacyMode} />;

export const teammateSettingsQuery = (account: string | undefined) =>
  queryOptions({ queryKey: ["teammate-messages", account], queryFn: api.getTeammateMessages, gcTime: account ? Infinity : 0, staleTime: 0 });

/** One choice for this account across all teams. Refresh when Settings opens in case another device changed it. */
export function TeammateSettings({ account }: { account: string | undefined }) {
  const label = "Teammate messages";
  const client = useQueryClient();
  const query = teammateSettingsQuery(account);
  const { data, isError } = useQuery(query);
  const [saving, setSaving] = useState<TeammateMessages>();
  const change = async (next: TeammateMessages) => {
    setSaving(next);
    try {
      await client.cancelQueries({ queryKey: query.queryKey });
      client.setQueryData(query.queryKey, await api.setTeammateMessages(next));
    } catch (err) {
      showError("Couldn’t save the change", err);
      await client.invalidateQueries(query);
    } finally {
      setSaving(undefined);
    }
  };
  return (
    <Setting label={label} tip="Should we wait for you to approve agent messages from teammates?" className="setting-choice">
      <Picker
        label={label}
        value={saving ?? data ?? ""}
        disabled={!data || !!saving}
        placeholder={isError ? "Unavailable" : ""}
        options={[{ value: "ask", label: "Ask" }, { value: "immediate", label: "Accept" }]}
        onChange={(next) => void change(next === "immediate" ? "immediate" : "ask")}
        align="end"
      />
    </Setting>
  );
}

/** Whether a PR review is canceled once its commit's branch has a newer one (main/prReviews.ts): on at first. */
export const ReviewSettings = () => (
  <SwitchSetting label="Interrupt review bots" tip="Should we cancel old review bots?" query="cancel-stale-reviews" get={api.getCancelStaleReviews} set={api.setCancelStaleReviews} />
);

/** Whether the computer's kept awake while an agent's at work (main/caffeinate.ts): Caffeinate at first. */
export const CaffeinateSettings = () => (
  <ChoiceSetting label="While agents are running" query="caffeinate" choices={[{ label: "Caffeinate", value: true }, { label: "Don’t caffeinate", value: false }]} get={api.getCaffeinate} set={api.setCaffeinate} />
);

export function UpdateSettings() {
  const client = useQueryClient();
  const version = useQuery({ queryKey: ["app-version"], queryFn: api.appVersion, staleTime: Infinity }).data;
  const update = useAppUpdate();
  const [latest, setLatest] = useState(false);
  const check = useMutation({
    mutationFn: () => api.checkForUpdate(),
    onSuccess: (found) => {
      if (found) client.setQueryData(["update"], found);
      setLatest(!found);
    },
    onError: (err) => showError("Couldn’t check for updates", err),
  });
  const install = useMutation({ mutationFn: () => api.installUpdate(), onError: (err) => showError("Couldn’t update", err) });
  // Found: downloading, then ready; else being looked for, or none newer.
  const found = update && (update.downloaded ? `${update.version} is ready` : `Downloading ${update.version}…`);
  const status = found || (check.isPending && "Checking…") || (latest && "Up to date");
  // Its row from the first frame, the version once it's read: nothing under it moves as it comes.
  return (
    <Setting label="Void version">
      <span className="setting-value" role="status">{[version, status].filter(Boolean).join(" · ")}</span>
      {update ? (
        <button type="button" className="button" disabled={install.isPending || install.isSuccess} onClick={() => install.mutate()}>Update</button>
      ) : (
        <button type="button" className="button" disabled={check.isPending} onClick={() => check.mutate()}>Check for updates</button>
      )}
    </Setting>
  );
}
