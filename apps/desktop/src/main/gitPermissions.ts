import { DEFAULT_GIT_PERMISSIONS } from "../shared/shipping";
import { NO_PROJECT, type GitAsk, type GitPermissions, type Project } from "../shared/types";
import { cloudState } from "./cloud";
import { projectRepo } from "./cloudSync";
import { store } from "./data";
import type { StoredProject } from "./store";
import { teamProjects } from "./teamProjects";

type Instructions = Pick<Project, "gitScope" | "gitPermissions" | "mergeInto">;

const isAsk = (value: unknown): value is GitAsk => value === "allow" || value === "ask";
const isOn = (value: unknown): value is boolean => typeof value === "boolean";

/** What each instruction can be: on or off, or one of a step's two (of its own accord, or asked first). */
const KINDS: Record<keyof GitPermissions, (value: unknown) => boolean> = { commits: isOn, commit: isAsk, push: isAsk, prs: isOn, create: isAsk, merge: isAsk };
const isKey = (key: string): key is keyof GitPermissions => Object.hasOwn(KINDS, key);

/** A change to a project's instructions as it may be kept; one that can't be, refused. */
export function gitChange(change: Partial<GitPermissions>): Partial<GitPermissions> {
  const entries = Object.entries(change);
  if (!entries.every(([key, value]) => isKey(key) && KINDS[key](value))) throw new Error("That's no GitHub instruction.");
  return Object.fromEntries(entries);
}

export const resolveGitPermissions = (saved: Partial<GitPermissions>): GitPermissions => ({
  commits: isOn(saved.commits) ? saved.commits : DEFAULT_GIT_PERMISSIONS.commits,
  commit: isAsk(saved.commit) ? saved.commit : DEFAULT_GIT_PERMISSIONS.commit,
  push: isAsk(saved.push) ? saved.push : DEFAULT_GIT_PERMISSIONS.push,
  prs: isOn(saved.prs) ? saved.prs : DEFAULT_GIT_PERMISSIONS.prs,
  create: isAsk(saved.create) ? saved.create : DEFAULT_GIT_PERMISSIONS.create,
  merge: isAsk(saved.merge) ? saved.merge : DEFAULT_GIT_PERMISSIONS.merge,
});

/** GitHub permissions follow the task's team. The merge target always belongs to the local project. */
export async function gitInstructions(project: StoredProject | undefined, teamId?: string): Promise<Instructions> {
  const { me, currentTeam, shared } = cloudState();
  const team = teamId ?? currentTeam;
  const local = project?.mergeInto ? { mergeInto: project.mergeInto } : {};
  // A team's instructions (and its memories and skills: the window goes by gitScope) only once this computer shares with it.
  if (project && project.id !== NO_PROJECT && team && me && shared?.includes(team)) {
    const repo = await projectRepo(project);
    const row = teamProjects().find((r) => r.org_id === team && !r.removed_at && (repo ? r.repo === repo : r.id === project.id));
    if (row) {
      return {
        ...local,
        gitScope: { projectId: row.id, teamId: team, userId: me.id },
        gitPermissions: resolveGitPermissions(row.git?.defaults ?? {}),
      };
    }
  }
  return { ...local, gitPermissions: resolveGitPermissions(project?.gitPermissions ?? {}) };
}

/** A Main agent follows the same instructions as the project's settings. */
export async function gitPermissions(projectId: string, teamId?: string): Promise<GitPermissions> {
  const project = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  return (await gitInstructions(project, teamId)).gitPermissions;
}
