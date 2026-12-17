import clsx from "clsx";
import type { GitAsk, GitPermissions, Project } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import { updateState } from "../queries";
import { showError } from "../ui/ErrorPopups";
import "./Settings.css";

/** A row's choices, each in words saying what it does, and the one it has at first (none: it's asked of GitHub). */
type Choices<T> = { options: [{ label: string; value: T }, { label: string; value: T }]; byDefault?: T };

const COMMITS: Choices<boolean> = { options: [{ label: "Make commits", value: true }, { label: "Don’t commit", value: false }], byDefault: true };
const PRS: Choices<boolean> = { options: [{ label: "Make PRs", value: true }, { label: "Don’t make PRs", value: false }] };
const asks = (verb: string): Choices<GitAsk> => ({ options: [{ label: `${verb} without asking`, value: "allow" }, { label: "Ask first", value: "ask" }], byDefault: "ask" });

/**
 * One instruction's row (docs/design.md, On or off): its label (104), its dropdown at its right; `sub`, one there only while
 * the one over it is on, its label 16 in.
 */
function Row<T extends boolean | GitAsk>({ label, value, choices, sub = false, onChange }: { label: string; value: T; choices: Choices<T>; sub?: boolean; onChange: (value: T) => void }) {
  const options = choices.options.map((o) => ({ label: o.label, value: String(o.value) }));
  const pick = (next: string) => {
    const picked = choices.options.find((o) => String(o.value) === next);
    if (picked && picked.value !== value) onChange(picked.value);
  };
  return (
    <div className={clsx("setting", sub && "setting-sub")}>
      <span className="setting-label">{label}</span>
      <Picker label={label} value={String(value)} options={options} onChange={pick} align="end" byDefault={choices.byDefault === undefined ? undefined : String(choices.byDefault)} />
    </div>
  );
}

/**
 * A git project's AI GitHub instructions (docs/design.md, A project's settings; main/gitPermissions.ts): what its tasks' Swarm
 * Managers may do with their work. Commits, then Push under it, of their own accord or asked first; Pull requests, then
 * Create and Merge under it, each of their own accord or asked first. Push and Pull requests only while they commit, Create
 * and Merge only while they make pull requests: what's under one turned off goes. Picked, shown at once, then saved.
 */
export function GitSettings({ project }: { project: Project }) {
  const now = project.gitPermissions;
  const set = (change: Partial<GitPermissions>) =>
    void updateState(
      () => api.setGitPermissions(project.id, change),
      (s) => ({ ...s, projects: s.projects.map((p) => (p.id === project.id ? { ...p, gitPermissions: { ...p.gitPermissions, ...change } } : p)) }),
    ).catch((err: unknown) => showError("Couldn’t change the GitHub instructions", err));
  return (
    <>
      <h2 className="section-label git-settings-label">AI GitHub instructions</h2>
      <Row label="Commits" value={now.commits} choices={COMMITS} onChange={(commits) => set({ commits })} />
      {now.commits && <Row label="Push" value={now.push} choices={asks("Push")} sub onChange={(push) => set({ push })} />}
      {now.commits && <Row label="Pull requests" value={now.prs} choices={PRS} onChange={(prs) => set({ prs })} />}
      {now.commits && now.prs && <Row label="Create" value={now.create} choices={asks("Create")} sub onChange={(create) => set({ create })} />}
      {now.commits && now.prs && <Row label="Merge" value={now.merge} choices={asks("Merge")} sub onChange={(merge) => set({ merge })} />}
    </>
  );
}
