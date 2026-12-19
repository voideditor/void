import { existsSync } from "node:fs";
import path from "node:path";
import { NO_PROJECT, type GitPermissions, type GitScope } from "../shared/types";
import { ok } from "./account";
import { projectRepo, projectRow, repoOf, type Session } from "./cloudSync";
import { store } from "./data";
import { resolveGitPermissions } from "./gitPermissions";
import { projectRoot } from "./git";
import { cloneRepo } from "./github";
import { oneAtATime, serialized } from "./layout";
import type { StoredProject } from "./store";

// Projects per team (docs/design.md, The sidebar): a team's projects are one list its members share, the cloud's
// (supabase/migrations' projects, a repository on GitHub each), shown in the sidebar while that team is. A project here is on
// it by its folder's repository; one not on GitHub can't be shared, so it's in the teams it's been put in here alone
// (StoredProject's teams). One on a team's list that isn't on this computer is shown too, to set up.

/** One of a team's projects, as the cloud has it. removed_at: taken off the team's list (kept, for if it's added again). */
export interface TeamProject {
  id: string;
  org_id: string;
  repo: string;
  name: string;
  removed_at: string | null;
  git?: { defaults: Partial<GitPermissions> };
}

/** A project of the team shown's list: by its name in the list; one not on this computer, its repository (`remote`). */
export interface Listed {
  project: StoredProject;
  name: string;
  remote: string | null;
}

/** The account's teams' projects, as they were last read (as the app starts, as they were kept: cloud.ts). */
let rows: TeamProject[] = [];

export const teamProjects = (): TeamProject[] => rows;
/** Keep only the five shared permissions from earlier cloud caches, including when starting offline. */
export function keepTeamProjects(kept: TeamProject[]): void {
  rows = kept.map(({ git, ...project }) => ({ ...project, git: { defaults: resolveGitPermissions(git?.defaults ?? {}) } }));
}
const onList = (row: TeamProject) => row.removed_at === null;
const NOT_REACHED = "Can’t reach Void’s servers right now, so the team’s list can’t be changed.";

/** The project subscription carries all shared permissions. */
const reading = oneAtATime();
export const readTeamProjects = ({ client, teams }: Session): Promise<void> =>
  reading(async () => {
    const ids = teams.map((t) => t.id);
    if (!ids.length) {
      rows = [];
      return;
    }
    const projects = ok(await client.from("projects").select("*").in("org_id", ids));
    rows = projects.map((r) => ({
      id: r.id, org_id: r.org_id, repo: r.repo, name: r.name, removed_at: r.removed_at ?? null,
      git: { defaults: r.git_project_settings },
    }));
  });

/** Each team's repositories on its list, to the project here of each (its first), else to the list's. */
export function listedRepos(team: string, here: { project: StoredProject; repo: string }[]): Map<string, string> {
  const listed = rows.filter((r) => r.org_id === team && onList(r)).map((r): [string, string] => [r.repo, r.id]);
  // Reversed, so a repository's first project here wins.
  return new Map([...listed, ...[...here].reverse().map(({ project, repo }): [string, string] => [repo, project.id])]);
}

/** The teams of the account's its tasks are in. */
async function teamsOfTasks(ours: Set<string>): Promise<(projectId: string) => string[]> {
  const threads = await store.threads();
  return (projectId) => [...new Set(threads.flatMap((t) => (t.projectId === projectId && t.teamId && ours.has(t.teamId) ? [t.teamId] : [])))];
}

/**
 * Each project here in no team of the account's yet (from before each was a team's, added signed out, or another account's)
 * put in the teams its tasks are in, else the team shown; then each on GitHub put on the list of each team it's in here
 * whose list hasn't got it at all (added offline, say: one taken off a list stays off it).
 */
export async function placeProjects(s: Session): Promise<void> {
  const team = s.current;
  if (!team) return;
  const ours = new Set(s.teams.map((t) => t.id));
  const teamsOf = await teamsOfTasks(ours);
  const projects = await serialized(async () => {
    const all = await store.projects();
    const unplaced = all.filter((p) => !p.removedAt && p.id !== NO_PROJECT && !(p.teams && (p.teams.length === 0 || p.teams.some((t) => ours.has(t)))));
    for (const p of unplaced) {
      const ofTasks = teamsOf(p.id);
      p.teams = ofTasks.length > 0 ? ofTasks : [team];
    }
    if (unplaced.length > 0) await store.saveProjects(all);
    return all;
  });
  let added = false;
  for (const p of projects) {
    const repo = !p.removedAt && p.path ? await repoOf(p.path) : null;
    if (!repo) continue;
    for (const t of p.teams ?? []) {
      if (!ours.has(t) || rows.some((r) => r.org_id === t && r.repo === repo)) continue;
      await projectRow(s, t, repo, p.name);
      added = true;
    }
  }
  if (added) await readTeamProjects(s);
}

/** A project here on the team's list: as the list says, one of its repository on it; else as it's been put in teams here. */
const isOn = (project: StoredProject, team: string, row: TeamProject | undefined) =>
  row ? onList(row) : project.id === NO_PROJECT || !project.teams || project.teams.includes(team);

/**
 * The team's list, as the sidebar shows it: the projects here on it (No project on every team's; one not sorted into teams
 * yet, on each, as before), each by its name there, a repository's first project alone; then those not on this computer.
 */
export async function listedIn(team: string, stored: StoredProject[]): Promise<Listed[]> {
  const ofTeam = rows.filter((r) => r.org_id === team);
  const here = new Set<string>();
  const listed: Listed[] = [];
  for (const project of stored) {
    const repo = project.id === NO_PROJECT ? null : await projectRepo(project);
    const row = repo === null ? undefined : ofTeam.find((r) => r.repo === repo);
    if (!isOn(project, team, row) || (repo !== null && here.has(repo))) continue;
    if (repo !== null) here.add(repo);
    listed.push({ project, name: row?.name ?? project.name, remote: null });
  }
  for (const r of ofTeam) if (onList(r) && !here.has(r.repo)) listed.push({ project: { id: r.id, name: r.name }, name: r.name, remote: r.repo });
  return listed;
}

/** The list's row for a project here (by its repository) or not on this computer (by its own id). */
export async function rowOf(team: string, projectId: string): Promise<{ row: TeamProject | undefined; stored: StoredProject | undefined }> {
  const stored = (await store.projects()).find((p) => p.id === projectId && !p.removedAt);
  const repo = stored ? await projectRepo(stored) : null;
  const row = rows.find((r) => r.org_id === team && onList(r) && (stored ? r.repo === repo : r.id === projectId));
  return { row, stored };
}

/**
 * Put in the team shown (added, made or set up while it shows): here, and one on GitHub on the team's list too (back on it,
 * if it was taken off). Offline, it's put on the list once the cloud's reached (placeProjects).
 */
export async function joinTeam(s: Session | null, team: string | null, projectId: string): Promise<void> {
  if (!team) return;
  const project = await serialized(async () => {
    const projects = await store.projects();
    const p = projects.find((x) => x.id === projectId);
    if (p && !p.teams?.includes(team)) {
      p.teams = [...(p.teams ?? []), team];
      await store.saveProjects(projects);
    }
    return p;
  });
  const repo = project?.path ? await repoOf(project.path) : null;
  if (!s || !project || !repo) return;
  const id = await projectRow(s, team, repo, project.name);
  if (rows.some((r) => r.id === id && !onList(r))) ok(await s.client.from("projects").update({ removed_at: null }).eq("id", id));
  await readTeamProjects(s);
}

/**
 * Taken off the team shown's list: off the cloud's, for everyone in the team (one on GitHub, or not on this computer), and
 * out of the team here; in no team then, out of the app (its chats kept: added again, they're back).
 */
export async function leaveTeam(s: Session | null, team: string, projectId: string, scope?: GitScope): Promise<void> {
  const { row, stored } = await rowOf(team, projectId);
  if (scope?.projectId !== row?.id || (!row && !stored)) throw new Error("The project changed. Try again.");
  if (row) {
    if (!s) throw new Error(NOT_REACHED);
    if (s.current !== team || scope?.userId !== s.me.id) throw new Error("The account or team changed. Try again.");
    const result = await s.client.rpc("remove_team_project", { p_org: team, p_project: row.id });
    if (result.error?.code === "PGRST202") throw new Error("Project removal is unavailable until the server can preserve shared keys.");
    ok(result);
    await readTeamProjects(s);
  }
  if (!stored) return;
  await serialized(async () => {
    const projects = await store.projects();
    const p = projects.find((x) => x.id === projectId);
    if (!p) return;
    p.teams = (p.teams ?? []).filter((t) => t !== team);
    if (p.teams.length === 0) p.removedAt = Date.now();
    await store.saveProjects(projects);
  });
}

/** Renamed while its team shows: one on the team's list, there, for everyone in it. Whether it was on it. */
export async function renameInTeam(s: Session | null, team: string, projectId: string, name: string): Promise<boolean> {
  const { row } = await rowOf(team, projectId);
  if (!row) return false;
  if (!s) throw new Error(NOT_REACHED);
  ok(await s.client.from("projects").update({ name }).eq("id", row.id));
  await readTeamProjects(s);
  return true;
}

/** `folder`'s checkout of the repository (its main one's folder); null, not one. */
async function checkoutOf(folder: string, repo: string): Promise<string | null> {
  const root = await projectRoot(folder);
  return (await repoOf(root, true)) === repo ? root : null;
}

/** The repository cloned into the folder new projects go in (one there already of it, as it is). */
export async function cloned(repo: string): Promise<string> {
  const folder = path.join((await store.projectsFolder()).path, repo.split("/").at(-1) ?? repo);
  if (!(existsSync(folder) && (await repoOf(folder)) === repo)) await cloneRepo(repo, folder);
  return folder;
}

/**
 * A team's project not on this computer (`id`, on the team shown's list), set up here: the folder chosen (a checkout of its
 * repository: else, `error`), else a project here of it already (removed from the app, say), else it cloned. Made a project
 * here, it has the list's id, so its board stays the one shown. Its id here.
 */
export async function setUpHere(s: Session | null, team: string, id: string, folder: string | null): Promise<{ projectId: string } | { error: string }> {
  const row = rows.find((r) => r.id === id && r.org_id === team);
  if (!row) throw new Error("Project not found.");
  const root = folder === null ? null : await checkoutOf(folder, row.repo);
  if (folder !== null && root === null) return { error: `That folder isn’t a checkout of ${row.repo.replace(/^github\.com\//, "")}.` };
  const all = await store.projects();
  const repos = await Promise.all(all.map(async (p) => (p.path && existsSync(p.path) ? repoOf(p.path) : null)));
  const known = root === null ? all.find((_, i) => repos[i] === row.repo) : all.find((p) => p.path === root);
  const where = known?.path ?? root ?? (await cloned(row.repo));
  const projectId = known?.id ?? row.id;
  await serialized(async () => {
    const projects = await store.projects();
    const project = projects.find((p) => p.id === projectId);
    if (project) {
      delete project.removedAt;
      attachFolder(project, where);
    } else projects.push({ id: projectId, name: row.name, path: where, teams: [] });
    await store.saveProjects(projects);
  });
  await joinTeam(s, team, projectId);
  return { projectId };
}

/** The connected checkout replaces any remembered repository from a previous folder. */
export function attachFolder(project: StoredProject, root: string): void {
  delete project.detachedRepo;
  project.path = root;
}
