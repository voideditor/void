import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

function PickerSetting<T extends string>({ label, options, byDefault, get, set }: { label: string; options: { value: T; label: string }[]; byDefault: T; get: () => Promise<T>; set: (value: T) => Promise<T> }) {
  const { value, change } = useSetting(label, get, set);
  if (!value) return null;
  const pick = (next: string) => {
    const picked = options.find((option) => option.value === next);
    if (picked) change(picked.value);
  };
  return <Setting label={label}><Picker label={label} value={value} options={options} onChange={pick} align="end" byDefault={byDefault} /></Setting>;
}

const THEMES: { value: Theme; label: string }[] = [{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }];
const ENGINES: { value: SearchEngine; label: string }[] = [{ value: "google", label: "Google" }, { value: "duckduckgo", label: "DuckDuckGo" }, { value: "bing", label: "Bing" }];

// Dark till one's picked (main/appearance.ts); Google (main/browser.ts).
export const AppearanceSettings = () => <PickerSetting label="Theme" options={THEMES} byDefault="dark" get={api.getTheme} set={api.setTheme} />;
export const BrowserSettings = () => <PickerSetting label="Search engine" options={ENGINES} byDefault="google" get={api.getSearchEngine} set={api.setSearchEngine} />;

/** One of an on-or-off setting's two: its words, saying what it does, the value it sets, and whether it's the one it has at first. */
type Choice = { label: string; value: boolean; byDefault?: true };

/**
 * Something on or off, as a dropdown of the two, each by what it does (docs/design.md, On or off): its row's label what
 * it's about, `tip` saying more. Its row from the first frame, picked once it's read: nothing under it moves as it comes.
 */
function ChoiceSetting({ label, tip, query, choices, get, set }: { label: string; tip?: string; query: string; choices: [Choice, Choice]; get: () => Promise<boolean>; set: (value: boolean) => Promise<boolean> }) {
  const { value, change } = useSetting(query, get, set);
  const words = <span>{label}</span>;
  const options = choices.map((choice) => ({ label: choice.label, value: String(choice.value) }));
  const first = choices.find((choice) => choice.byDefault);
  return (
    <div className="setting setting-choice">
      {tip ? <Tip label={tip}>{words}</Tip> : words}
      <Picker label={label} value={value === undefined ? "" : String(value)} options={options} onChange={(next) => change(next === "true")} align="end" byDefault={first && String(first.value)} />
    </div>
  );
}

/** Whether the app sends usage data (main/analytics.ts; Don’t share, its privacy mode): Share at first. */
export const PrivacySettings = () => (
  <ChoiceSetting label="Analytics" query="privacy-mode" choices={[{ label: "Share", value: false, byDefault: true }, { label: "Don’t share", value: true }]} get={api.getPrivacyMode} set={api.setPrivacyMode} />
);

/** Whether a PR review is canceled once its commit's branch has a newer one (main/prReviews.ts): Cancel at first. */
export const ReviewSettings = () => (
  <ChoiceSetting
    label="Stale PR reviewers"
    tip="Cancels a run if a newer commit is created"
    query="cancel-stale-reviews"
    choices={[{ label: "Cancel", value: true, byDefault: true }, { label: "Don’t cancel", value: false }]}
    get={api.getCancelStaleReviews}
    set={api.setCancelStaleReviews}
  />
);

/** Whether the computer's kept awake while an agent's at work (main/caffeinate.ts): Caffeinate at first. */
export const CaffeinateSettings = () => (
  <ChoiceSetting label="While agents are running" query="caffeinate" choices={[{ label: "Caffeinate", value: true, byDefault: true }, { label: "Don’t caffeinate", value: false }]} get={api.getCaffeinate} set={api.setCaffeinate} />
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
