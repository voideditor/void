import { queryOptions, useQuery } from "@tanstack/react-query";
import { GitBranch, GitMerge } from "lucide-react";
import type { Project, Thread } from "../shared/types";
import { api } from "./api";
import { queryClient, save, statusQuery, updateState } from "./queries";
import { Dropdown, PillMenu, type MenuEntry } from "./RightClickMenu";
import { report } from "./ui/ErrorPopups";

// Where a task's work merges into (docs/design.md, Project › title; A project's settings): its own (Thread.mergeInto), in its
// title bar, and its project's new tasks' (Project.mergeInto), in its settings. Unset, either, the default branch.

/** The project's branches, read as its page or settings show, and again as its picker's pointed at: one made since is there. */
const branchesQuery = (projectId: string) => queryOptions({ queryKey: ["branches", projectId], queryFn: () => api.branches(projectId), staleTime: 0 });

const readBranches = (projectId: string) => void queryClient.prefetchQuery(branchesQuery(projectId));

/** `item` merging into `branch` (null: the default one, unset). */
function withMergeInto<T extends { mergeInto?: string }>(item: T, branch: string | null): T {
  const next = { ...item };
  if (branch) next.mergeInto = branch;
  else delete next.mergeInto;
  return next;
}

/** What a picker's menu lists: the project, its branches read (`listed`), the one picked, and those it leaves out. */
interface Choices {
  project: Project;
  listed: string[];
  into: string;
  leaveOut?: ReadonlySet<string>;
  heading?: string;
}

/**
 * A picker's menu: `heading`, then the project's branches as a list's rows, each `GitBranch` before it: the default one
 * first ("default" at its right), then the others, the newest first (but `leaveOut`'s), the one picked by its background.
 * One picked, `pick` (null for the default one).
 */
function branchEntries({ project, listed, into, leaveOut = new Set(), heading }: Choices, pick: (branch: string | null) => void): MenuEntry[] {
  const { defaultBranch } = project;
  const names = [...new Set([defaultBranch, ...listed, into])].filter((name): name is string => !!name && (name === into || !leaveOut.has(name)));
  return [
    ...(heading ? [{ heading }] : []),
    ...names.map(
      (name): MenuEntry => ({
        label: name,
        id: name,
        icon: <GitBranch size={14} />,
        checked: name === into,
        ...(name === defaultBranch && { detail: "default" }),
        run: () => {
          if (name !== into) pick(name === defaultBranch ? null : name);
        },
      }),
    ),
  ];
}

/** A task merging into `branch` from now on: its lines read again at once, counted from there now. */
function setMergeInto(task: Thread, branch: string | null) {
  const { projectId } = task;
  void updateState(() => api.setMergeInto(task.id, branch), (s) => ({ ...s, threads: s.threads.map((t) => (t.id === task.id ? withMergeInto(t, branch) : t)) }))
    .then(() => (projectId ? queryClient.invalidateQueries({ queryKey: statusQuery(projectId).queryKey }) : undefined))
    .catch(report);
}

/**
 * Where a task merges into, at its title bar's right before its priority (docs/design.md, Project › title): a pill, `GitMerge`
 * and the branch, its tooltip saying so; its menu the project's branches but its own and its agents' (which merge into it).
 * Only in a repository, for a task with a worktree (or one to come: being made, or in the backlog).
 */
export function MergeIntoPill({ project, task }: { project: Project; task: Thread }) {
  const listed = useQuery({ ...branchesQuery(project.id), enabled: project.git }).data ?? [];
  const into = task.mergeInto ?? project.defaultBranch;
  if (!project.git || !project.path || !into || (task.worktreePath === null && !task.unassigned && !task.making)) return null;
  const own = new Set(project.worktrees.flatMap((w) => (w.branch && (w.path === task.worktreePath || w.task === task.worktreePath) ? [w.branch] : [])));
  return (
    <Dropdown
      picker
      align="end"
      tip={`Merges into ${into}`}
      tipSide="bottom"
      entries={branchEntries({ project, listed, into, leaveOut: own, heading: "Merge into" }, (branch) => setMergeInto(task, branch))}
      trigger={
        <button type="button" className="pill" aria-label="Merges into" onPointerEnter={() => readBranches(project.id)} onFocus={() => readBranches(project.id)}>
          <GitMerge size={14} />
          <span className="pill-label">{into}</span>
        </button>
      }
    />
  );
}

/**
 * A project's settings' New tasks merge into (docs/design.md, A project's settings): the branch each new task merges into as
 * it's made, the default one at first; a pill at the row's right, its menu the project's branches. Only in a repository.
 */
export function MergeIntoSetting({ project }: { project: Project }) {
  const listed = useQuery({ ...branchesQuery(project.id), enabled: project.git }).data ?? [];
  const into = project.mergeInto ?? project.defaultBranch;
  if (!project.git || !project.path || !into) return null;
  const pick = (branch: string | null) => save(() => api.setProjectMergeInto(project.id, branch), (s) => ({ ...s, projects: s.projects.map((p) => (p.id === project.id ? withMergeInto(p, branch) : p)) }));
  return (
    <div className="setting setting-choice">
      <span>New tasks merge into</span>
      <PillMenu label="New tasks merge into" icon={<GitMerge size={14} />} text={into} align="end" entries={branchEntries({ project, listed, into }, pick)} />
    </div>
  );
}
