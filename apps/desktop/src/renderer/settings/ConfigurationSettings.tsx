import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import type { MessageDirection } from "../../shared/teams";
import type { NotificationSetting, SearchEngine, TeammateMessages, Theme } from "../../shared/types";
import { defaultWorktreeMode, type WorktreeMode } from "../../shared/worktreeMode";
import { api, platform } from "../api";
import { Picker } from "../Picker";
import { updateStatus, useAiSettings, useAppUpdate, useDrawnWithChanges } from "../queries";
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

/** A choice of a few, by its label; never dimmed or disabled: till it's read, a click does nothing. */
function PickerSetting<T extends string>({ label, options, get, set }: { label: string; options: { value: T; label: string }[]; get: () => Promise<T>; set: (value: T) => Promise<T> }) {
  const { value, change } = useSetting(label, get, set);
  const pick = (next: string) => {
    const picked = options.find((option) => option.value === next);
    if (picked) change(picked.value);
  };
  return (
    <Setting label={label} className="setting-choice">
      <Picker label={label} value={value ?? ""} waiting={!value} options={options} onChange={pick} align="end" />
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
 * Never dimmed or disabled: till it's read, a click does nothing.
 */
function ChoiceSetting({ label, tip, query, choices, get, set }: { label: string; tip?: string; query: string; choices: [Choice, Choice]; get: () => Promise<boolean>; set: (value: boolean) => Promise<boolean> }) {
  const { value, change } = useSetting(query, get, set);
  const options = choices.map((choice) => ({ label: choice.label, value: String(choice.value) }));
  return (
    <Setting label={label} tip={tip} className="setting-choice">
      <Picker label={label} value={value === undefined ? "" : String(value)} waiting={value === undefined} options={options} onChange={(next) => change(next === "true")} align="end" />
    </Setting>
  );
}

/**
 * Something on or off whose row's label names what's on (Analytics, Interrupt PR reviews): a switch, black and white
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

/**
 * Kept once read, Void's cloud reached or not (useTeamsRead reads them as the window opens): Settings opens with them, and
 * reads them again as it's shown (another device may have changed them). Dropped as it shut, they were read only once it was
 * open again, both pickers drawn empty till then (a frame or more on a slower Mac).
 */
export const teammateSettingsQuery = (account: string | undefined, direction: MessageDirection) =>
  queryOptions({
    queryKey: ["teammate-messages", account, direction],
    queryFn: () => api.getTeammateMessages(direction),
    staleTime: 0,
  });

/** Both choices apply across teams. Refresh on open in case another device changed them. */
export function TeammateSettings({ account }: { account: string | undefined }) {
  return (
    <>
      <MessagePermission
        account={account}
        direction="outgoing"
        label="My AI can message teammates"
        tip="Ask before your AI sends a message to a teammate’s chat."
      />
      <MessagePermission
        account={account}
        direction="incoming"
        label="Teammates can message my AI"
        tip="Ask before your AI accepts a message from a teammate or their AI."
      />
    </>
  );
}

function MessagePermission({ account, direction, label, tip }: { account: string | undefined; direction: MessageDirection; label: string; tip: string }) {
  const client = useQueryClient();
  const query = teammateSettingsQuery(account, direction);
  const { data, error, refetch } = useQuery(query);
  const [saving, setSaving] = useState<TeammateMessages>();
  // Never dimmed or disabled (Mathew's call, Dec 31: "in place never disabled"): read or saved meanwhile, a click does nothing
  // more; not read (Void's servers out of reach), clicked, an error popup says why, and it's read again.
  const unavailable = (err: Error) => {
    showError("Couldn’t load the setting", err);
    void refetch();
  };
  const change = async (next: TeammateMessages) => {
    setSaving(next);
    try {
      await client.cancelQueries({ queryKey: query.queryKey });
      client.setQueryData(query.queryKey, await api.setTeammateMessages(next, direction));
    } catch (err) {
      showError("Couldn’t save the change", err);
      await client.invalidateQueries(query);
    } finally {
      setSaving(undefined);
    }
  };
  return (
    <Setting label={label} tip={tip} className="setting-choice">
      <Picker
        label={label}
        value={saving ?? data ?? ""}
        waiting={!!saving || (!data && !error)}
        instead={!data && error ? () => unavailable(error) : undefined}
        placeholder={error ? "Unavailable" : ""}
        options={[{ value: "ask", label: "Ask" }, { value: "immediate", label: "Allow" }]}
        onChange={(next) => void change(next === "immediate" ? "immediate" : "ask")}
        align="end"
      />
    </Setting>
  );
}

/** Whether a PR bot's review is canceled once its pull request has a newer commit (main/prBotRuns.ts): on at first. */
export const ReviewSettings = () => (
  <SwitchSetting label="Interrupt PR bots" tip="Should we cancel old PR reviews?" query="cancel-stale-reviews" get={api.getCancelStaleReviews} set={api.setCancelStaleReviews} />
);

export const CommitCreditSetting = () => (
  <SwitchSetting
    label="Credit Void on commits"
    tip="Add void-editor as a co-author on agent commits and the first commit in new projects."
    query="commit-credit"
    get={api.getCommitCredit}
    set={api.setCommitCredit}
  />
);

/** Whether Cursor's told to trust the projects it works in, which it won't start in otherwise (main/projectTrust.ts): on at first. Only where Cursor's a provider. */
export function ProjectTrustSetting() {
  const cursor = useAiSettings()?.providers.some((provider) => provider.id === "cursor-agent");
  if (!cursor) return null;
  return <SwitchSetting label="Trust projects in Cursor" tip="Let Cursor start in your projects and run their hooks." query="project-trust" get={api.getProjectTrust} set={api.setProjectTrust} />;
}

/** Whether the computer's kept awake while an agent's at work (main/caffeinate.ts): Caffeinate at first. */
export const CaffeinateSettings = () => (
  <ChoiceSetting label="While agents are running" query="caffeinate" choices={[{ label: "Caffeinate", value: true }, { label: "Don’t caffeinate", value: false }]} get={api.getCaffeinate} set={api.setCaffeinate} />
);

/** One of Notifications' switches (main/notify.ts). */
const NotificationSwitch = ({ label, tip, kind }: { label: string; tip: string; kind: NotificationSetting }) => (
  <SwitchSetting label={label} tip={tip} query={`notify-${kind}`} get={() => api.getNotification(kind)} set={(on) => api.setNotification(kind, on)} />
);

/** Popups as the AI needs the user and as its turn ends (off at first), and their sound. The icon's badge is always on. */
export const NotificationSettings = () => (
  <>
    <NotificationSwitch label="Needs you" tip="Show a popup when the AI needs your permission or asked you for something." kind="asks" />
    <NotificationSwitch label="Finished" tip="Show a popup when the AI’s turn ends." kind="finished" />
    <NotificationSwitch label="Sound" tip="Play a notification sound." kind="sound" />
  </>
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
  // Found: downloading (how much of it), prepared on a Mac, then ready; else being looked for, or none newer.
  const status = (update && updateStatus(update)) || (check.isPending && "Checking…") || (latest && "Up to date");
  // Its row from the first frame, the version once it's read: nothing under it moves as it comes. Update only once it's
  // ready, a click restarting at once; till then (downloading, preparing) Check for updates, waiting, so the row keeps its height.
  // Never dimmed (docs/design.md, Buttons): busy, a click on either does nothing more, the status saying what's under way.
  return (
    <Setting label="Void version" value={<span role="status" className="update-status">{[version, status].filter(Boolean).join(" · ")}</span>}>
      {update?.downloaded ? (
        <button type="button" className="button" onClick={() => !install.isPending && install.mutate()}>Update</button>
      ) : (
        <button type="button" className="button" onClick={() => !check.isPending && !update && check.mutate()}>Check for updates</button>
      )}
    </Setting>
  );
}
