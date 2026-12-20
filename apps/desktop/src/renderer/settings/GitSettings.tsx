import { useQuery } from "@tanstack/react-query";
import clsx from "clsx";
import { GitBranch } from "lucide-react";
import type { GitAsk, GitPermissions, Project } from "../../shared/types";
import { api } from "../api";
import { Picker } from "../Picker";
import { updateState } from "../queries";
import { PillMenu, type MenuEntry } from "../RightClickMenu";
import { showError } from "../ui/ErrorPopups";
import { Setting, type projectAccess } from "./ProjectSettings";
import "./Settings.css";

type Choices<T> = { label: string; value: T }[];
type Access = ReturnType<typeof projectAccess>;

const PRS: Choices<boolean> = [{ label: "Use pull requests", value: true }, { label: "Push only", value: false }];
const asks = (verb: string): Choices<GitAsk> => [{ label: `${verb} without asking`, value: "allow" }, { label: "Ask first", value: "ask" }];
const COMMITS: Choices<GitAsk | false> = [...asks("Commit"), { label: "Don’t commit", value: false }];
const OWNER_ONLY = "Only team owners can change shared GitHub instructions.";

interface RowProps<T extends boolean | GitAsk> {
  label: string;
  value: T;
  choices: Choices<T>;
  sub?: boolean;
  disabled?: boolean;
  access: Access;
  onChange: (value: T) => void;
}

function Row<T extends boolean | GitAsk>({ label, value, choices, sub, disabled = false, access, onChange }: RowProps<T>) {
  const unavailable = access === "unavailable";
  const options = choices.map((o) => ({ label: o.label, value: String(o.value) }));
  const pick = (next: string) => {
    const picked = choices.find((o) => String(o.value) === next);
    if (picked && picked.value !== value) onChange(picked.value);
  };
  return (
    // A member's, read only: its choice at the row's right where an owner's picker is (the user's call, Dec 20: "the ask first
    // etc settings should go on the right"); who can change them said once, over them (GitSettings).
    <Setting label={label} className={clsx(sub && "setting-sub")} scope={access === "local" ? "local" : "shared"} disabled={disabled || unavailable}>
      {access === "member" ? (
        <span className="git-readonly">{choices.find((o) => o.value === value)?.label}</span>
      ) : (
        <Picker label={label} disabled={disabled || unavailable} value={unavailable ? "" : String(value)} placeholder="Unavailable" options={options} onChange={pick} align="end" />
      )}
    </Setting>
  );
}

function MergeInto({ project, attached }: { project: Project; attached: boolean }) {
  const { data, refetch } = useQuery({
    queryKey: ["into-branches", project.id, project.path],
    queryFn: () => api.intoBranches(project.id),
    staleTime: 0,
    enabled: attached && project.gitPermissions.commits,
  });
  if (!attached) {
    return (
      <span className="saved-merge-target">
        <GitBranch size={14} />
        <span className="label">{project.mergeInto ?? project.defaultBranch ?? "Repository default"}</span>
      </span>
    );
  }
  const picked = project.defaultBranch;
  const { branches, repoDefault } = data ?? { branches: picked ? [picked] : [], repoDefault: null };
  const pick = (branch: string) => () =>
    void updateState(() => api.setMergeInto(project.id, branch === repoDefault ? null : branch)).catch((err: unknown) => showError("Couldn’t change the merge branch", err));
  const entries: MenuEntry[] = branches.map((b) => ({ label: b, id: b, checked: b === picked, ...(b === repoDefault && { detail: "Default" }), run: pick(b) }));
  return <PillMenu label="Merge into" align="end" disabled={!project.gitPermissions.commits} icon={<GitBranch size={14} />} text={picked ?? "None"} entries={entries} onOpenChange={(open) => open && void refetch()} />;
}

function permissionChange(project: Project, change: Partial<GitPermissions>) {
  const scope = project.gitScope;
  const applies = (p: Project) =>
    p.id === project.id && p.gitScope?.projectId === scope?.projectId && p.gitScope?.userId === scope?.userId && p.gitScope?.teamId === scope?.teamId;
  void updateState(
    () => api.setGitPermissions(project.id, change, scope),
    (s) => ({ ...s, projects: s.projects.map((p) => (applies(p) ? { ...p, gitPermissions: { ...p.gitPermissions, ...change } } : p)) }),
  ).catch((err: unknown) => showError("Couldn’t change the GitHub instructions", err));
}

export function GitSettings({ project, access }: { project: Project; access: Access }) {
  const { gitPermissions: now } = project;
  const prsDisabled = !now.commits || !now.prs;
  const attached = !project.remote && !!project.path && project.git && project.branch !== null;
  const set = (change: Partial<GitPermissions>) => permissionChange(project, change);
  return (
    <>
      {/* Who can change them, once, over them (the user's call, Dec 20: it "appears way too many times" on each). */}
      {access === "member" && <p className="setting-note">{OWNER_ONLY}</p>}
      <Row label="Commit" value={now.commits && now.commit} choices={COMMITS} access={access}
        onChange={(commit) => set(commit ? { commits: true, commit } : { commits: false })} />
      <Row label="Push" value={now.push} choices={asks("Push")} sub disabled={!now.commits} access={access} onChange={(push) => set({ push })} />
      <Row label="Pull requests" value={now.prs} choices={PRS} disabled={!now.commits} access={access} onChange={(prs) => set({ prs })} />
      <Row label="Create PR" value={now.create} choices={asks("Create")} sub disabled={prsDisabled} access={access} onChange={(create) => set({ create })} />
      <Row label="Merge PR" value={now.merge} choices={asks("Merge")} sub disabled={prsDisabled} access={access} onChange={(merge) => set({ merge })} />
      {/* Its branch at the row's right: its picker; with no checkout, what it is, where the picker is (the user's rule, Dec 20:
          what's not editable now but is at other times goes where it's edited). */}
      <Setting label="Merge into" tip={attached ? undefined : "Add a Git repository to choose a branch."} scope="local" disabled={!attached || !now.commits}>
        <MergeInto project={project} attached={attached} />
      </Setting>
    </>
  );
}
