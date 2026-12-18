import type { GitAsk, GitPermissions, Project } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import { updateState } from "../queries";
import { showError } from "../ui/ErrorPopups";
import "./Settings.css";

/** A row's choices, each in words saying what it does, and the one it has at first (none: it's asked of GitHub). */
type Choices<T> = { options: [{ label: string; value: T }, { label: string; value: T }]; byDefault?: T };

const COMMITS: Choices<boolean> = { options: [{ label: "Make commits", value: true }, { label: "Don’t commit", value: false }], byDefault: true };
// Pull requests: used, or the work pushed only (the user's call, Dec 17: "Pull requests; Use pull requests; Push only").
const PRS: Choices<boolean> = { options: [{ label: "Use pull requests", value: true }, { label: "Push only", value: false }] };
const asks = (verb: string): Choices<GitAsk> => ({ options: [{ label: `${verb} without asking`, value: "allow" }, { label: "Ask first", value: "ask" }], byDefault: "ask" });

/**
 * One instruction's row (docs/design.md, On or off): its label (104), at every row's left (one there only while the one over
 * it is on, too: under that row, not in from it), its dropdown at its right.
 */
function Row<T extends boolean | GitAsk>({ label, value, choices, onChange }: { label: string; value: T; choices: Choices<T>; onChange: (value: T) => void }) {
  const options = choices.options.map((o) => ({ label: o.label, value: String(o.value) }));
  const pick = (next: string) => {
    const picked = choices.options.find((o) => String(o.value) === next);
    if (picked && picked.value !== value) onChange(picked.value);
  };
  return (
    <div className="setting">
      <span className="setting-label">{label}</span>
      <Picker label={label} value={String(value)} options={options} onChange={pick} align="end" byDefault={choices.byDefault === undefined ? undefined : String(choices.byDefault)} />
    </div>
  );
}

/**
 * A git project's GitHub instructions (docs/design.md, A project's settings; main/gitPermissions.ts): what its tasks' Swarm
 * Managers may do with their work. Commits, then Push under it, of their own accord or asked first; Pull requests (Use pull
 * requests, or Push only), then Create pull requests and Merge pull requests under it, each of their own accord or asked
 * first. Push and Pull requests only while they commit, Create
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
      <h2 className="section-label git-settings-label">GitHub instructions</h2>
      <Row label="Commits" value={now.commits} choices={COMMITS} onChange={(commits) => set({ commits })} />
      {now.commits && <Row label="Push" value={now.push} choices={asks("Push")} onChange={(push) => set({ push })} />}
      {now.commits && <Row label="Pull requests" value={now.prs} choices={PRS} onChange={(prs) => set({ prs })} />}
      {now.commits && now.prs && <Row label="Create pull requests" value={now.create} choices={asks("Create")} onChange={(create) => set({ create })} />}
      {now.commits && now.prs && <Row label="Merge pull requests" value={now.merge} choices={asks("Merge")} onChange={(merge) => set({ merge })} />}
    </>
  );
}
