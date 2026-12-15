import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "radix-ui";
import { useState } from "react";
import type { SearchEngine, Theme } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import { useAppUpdate, useDrawnWithChanges } from "../queries";
import { Tip } from "../Tip";
import { showError } from "../ui/ErrorPopups";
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
  if (!value) return null;
  const pick = (next: string) => {
    const picked = options.find((option) => option.value === next);
    if (picked) change(picked.value);
  };
  return <Setting label={label}><Picker label={label} value={value} options={options} onChange={pick} align="end" /></Setting>;
}

const THEMES: { value: Theme; label: string }[] = [{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }];
const ENGINES: { value: SearchEngine; label: string }[] = [{ value: "google", label: "Google" }, { value: "duckduckgo", label: "DuckDuckGo" }, { value: "bing", label: "Bing" }];

export const AppearanceSettings = () => <PickerSetting label="Theme" options={THEMES} get={api.getTheme} set={api.setTheme} />;
export const BrowserSettings = () => <PickerSetting label="Search engine" options={ENGINES} get={api.getSearchEngine} set={api.setSearchEngine} />;

export function PrivacySettings() {
  const { value: privacy, change } = useSetting("privacy-mode", api.getPrivacyMode, api.setPrivacyMode);
  // Its row from the first frame, set once it's read: nothing under it moves as it comes.
  return (
    <label className="setting setting-switch">
      <span>Share analytics</span>
      <Switch.Root className="switch" checked={privacy === false} disabled={privacy === undefined} onCheckedChange={(sharing) => change(!sharing)}>
        <Switch.Thumb className="switch-thumb" />
      </Switch.Root>
    </label>
  );
}

/** Whether a PR review is canceled once its commit's branch has a newer one (main/prReviews.ts): on at first. */
export function ReviewSettings() {
  const { value: cancel, change } = useSetting("cancel-stale-reviews", api.getCancelStaleReviews, api.setCancelStaleReviews);
  // Its row from the first frame, set once it's read: nothing under it moves as it comes.
  return (
    <label className="setting setting-switch">
      <Tip label="Cancels a run if a newer commit is created">
        <span>Cancel stale PR reviewers</span>
      </Tip>
      <Switch.Root className="switch" checked={cancel === true} disabled={cancel === undefined} onCheckedChange={change}>
        <Switch.Thumb className="switch-thumb" />
      </Switch.Root>
    </label>
  );
}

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
    <Setting label="Version">
      <span className="setting-value">{[version, status].filter(Boolean).join(" · ")}</span>
      {update ? (
        <button type="button" className="button" disabled={install.isPending || install.isSuccess} onClick={() => install.mutate()}>Update</button>
      ) : (
        <button type="button" className="button" disabled={check.isPending} onClick={() => check.mutate()}>Check for updates</button>
      )}
    </Setting>
  );
}
