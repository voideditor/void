import { existsSync } from "node:fs";
import path from "node:path";
import { NO_PROJECT, type TeamProjectScope } from "../shared/types";
import { ok } from "./account";
import type { ProjectRow } from "./cloudRows";
import { projectRepo, repoOf, type Session } from "./cloudSync";
import { store } from "./data";
import { projectRoot } from "./git";
import { cloneRepo } from "./github";
import { oneAtATime, serialized } from "./layout";
import { retainMemoryProjects } from "./memoryCache";
import { projectRow, replaceProjectRow } from "./projectRows";
import type { Shared } from "./remoteBoard";
import type { StoredProject } from "./store";

// Projects per team (docs/design.md, The sidebar): a team's projects are one list its members share, the cloud's
// (supabase/migrations' projects, a repository on GitHub each), shown in the sidebar while that team is. A project here is on
// it by its folder's repository; one not on GitHub can't be shared, so it's in the teams it's been put in here alone
// (StoredProject's teams). One on a team's list that isn't on this computer is shown too, to set up.

/** A deleted repository keeps a fresh, empty marker so older clients cannot automatically add it back. */
export type TeamProject = Required<ProjectRow>;

/** A project of the team shown's list: by its name in the list; one not on this computer, its repository (`remote`). */
export interface Listed {
  project: StoredProject;
  name: string;
  remote: string | null;
  deletedBefore?: number;
  teamScope?: TeamProjectScope;
}

/** The account's teams' projects, as they were last read (as the app starts, as they were kept: cloud.ts). */
let rows: TeamProject[] = [];

export const teamProjects = (): TeamProject[] => rows;
/** Keep the same project fields from the server and from older offline caches. */
export function keepTeamProjects(kept: ProjectRow[]): void {
  rows = kept.map((r) => ({
    id: r.id, org_id: r.org_id, repo: r.repo, name: r.name, removed_at: r.removed_at ?? null, deleted_before: r.deleted_before ?? null,
  }));
}
const onList = (row: TeamProject) => row.removed_at === null;
const NOT_REACHED = "Can’t reach Void’s servers right now, so the team’s list can’t be changed.";

const reading = oneAtATime();
export const readTeamProjects = ({ client, teams }: Session): Promise<void> =>
  reading(async () => {
    const ids = teams.map((t) => t.id);
    if (!ids.length) {
      rows = [];
      return;
    }
    keepTeamProjects(ok(await client.from("projects").select("*").in("org_id", ids)));
    for (const row of rows) if (row.deleted_before) replaceProjectRow(row);
  });

/** Drop stale remote tasks and memory snapshots immediately, including if the same repository was re-added. */
export function forgetDeleted(s: Session, others: Map<string, Shared>): void {
  const current = rows.filter((row) => row.org_id === s.current);
  const replacements = new Map(current.filter((row) => row.deleted_before).map((row) => [row.repo, row]));
  for (const [id, task] of others) {
    const project = task.projects && replacements.get(task.projects.repo);
    if (project && (project.removed_at || project.id !== task.project_id)) others.delete(id);
  }
  retainMemoryProjects(s, new Set(current.filter((row) => !row.removed_at).map((row) => row.id)));
}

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
  // On the lists of the teams this computer shares with alone (sharing.ts): another team's is told nothing of them.
  const shared = new Set(s.shared);
  for (const p of projects) {
    const repo = !p.removedAt && p.path ? await repoOf(p.path) : null;
    if (!repo) continue;
    for (const t of p.teams ?? []) {
      if (!ours.has(t) || !shared.has(t) || rows.some((r) => r.org_id === t && r.repo === repo)) continue;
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
 * yet, on each, as before), each by its name there, a repository's first project alone; then those not on this computer. An
 * error if git's stuck and can't say a project's repository; the board looks it up its own way (`repoIn`, state.ts).
 */
export async function listedIn(team: string, stored: StoredProject[], userId?: string, repoIn = projectRepo): Promise<Listed[]> {
  const ofTeam = rows.filter((r) => r.org_id === team);
  const scope = (row?: TeamProject) => row && userId ? { teamScope: { projectId: row.id, teamId: team, userId } } : {};
  const here = new Set<string>();
  const listed: Listed[] = [];
  // All at once: one after another, each that's stuck would be waited for in turn.
  const asked = await Promise.all(stored.map(async (project) => ({ project, repo: project.id === NO_PROJECT ? null : await repoIn(project) })));
  for (const { project, repo } of asked) {
    const row = repo === null ? undefined : ofTeam.find((r) => r.repo === repo);
    if (!isOn(project, team, row) || (repo !== null && here.has(repo))) continue;
    if (repo !== null) here.add(repo);
    listed.push({ project, name: row?.name ?? project.name, remote: null, ...scope(row), ...(row?.deleted_before && { deletedBefore: Date.parse(row.deleted_before) }) });
  }
  for (const r of ofTeam) if (onList(r) && !here.has(r.repo)) listed.push({ project: { id: r.id, name: r.name }, name: r.name, remote: r.repo, ...scope(r) });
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
  // On its list only once this computer shares with it (sharing.ts); till then, it's in the team here alone.
  if (!s || !project || !repo || !s.shared?.includes(team)) return;
  const id = await projectRow(s, team, repo, project.name);
  const removed = rows.find((r) => r.id === id && !onList(r));
  if (removed) {
    const change = { removed_at: null, ...(removed.deleted_before && { name: project.name }) };
    ok(await s.client.from("projects").update(change).eq("org_id", team).eq("id", id));
  }
  await readTeamProjects(s);
}

async function deleteShared(s: Session | null, row: TeamProject, scope?: TeamProjectScope): Promise<void> {
  if (!s) throw new Error(NOT_REACHED);
  if (s.current !== row.org_id || scope?.teamId !== row.org_id || scope.userId !== s.me.id) throw new Error("The account or team changed. Try again.");
  const result = await s.client.rpc("delete_team_project", { p_org: row.org_id, p_project: row.id });
  if (result.error?.code === "PGRST202") throw new Error("Project deletion isn’t available on this server yet.");
  ok(result);
  // A successful delete must still hide the project and clear local values if the follow-up read fails.
  const cached = rows.find((r) => r.id === row.id);
  if (cached) {
    cached.removed_at = cached.deleted_before = new Date().toISOString();
    replaceProjectRow(cached);
    await readTeamProjects(s).catch(() => {});
  }
}

/** Delete only the confirmed team project. A local checkout's variables are still needed by any other team using it. */
export async function deleteFromTeam(session: () => Session | null, team: string, projectId: string, scope?: TeamProjectScope): Promise<boolean> {
  const { row, stored } = await rowOf(team, projectId);
  if (scope?.projectId !== row?.id || (!row && !stored)) throw new Error("The project changed. Try again.");
  if (row) await deleteShared(session(), row, scope);
  if (!stored) return false;
  return serialized(async () => {
    const projects = await store.projects();
    const p = projects.find((x) => x.id === projectId && !x.removedAt);
    if (!p) return false;
    if (!row && p.teams && !p.teams.includes(team)) throw new Error("The project changed. Try again.");
    const others = new Set((p.teams ?? []).filter((t) => t !== team));
    // The same repository can have been added to another team on a teammate's computer.
    if (row) for (const other of rows) {
      if (other.repo !== row.repo || other.org_id === team) continue;
      if (onList(other)) others.add(other.org_id);
      else others.delete(other.org_id);
    }
    p.teams = [...others];
    if (p.teams.length === 0) p.removedAt = Date.now();
    await store.saveProjects(projects);
    return p.teams.length === 0;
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

/** The existing checkout, or the parent of a new checkout. An undefined parent uses the default location. */
export type ProjectLocation = { folder: string } | { cloneIn: string | undefined };

/** A team-supplied repository name must resolve to one child of the selected folder. Never overwrite an existing checkout. */
async function cloned(repo: string | null, parent?: string): Promise<string> {
  if (!repo) throw new Error("Choose a folder for this project.");
  const name = /^github\.com\/[a-z0-9][\w-]*\/([\w.-]+)$/i.exec(repo)?.[1];
  if (!name || name === "." || name === "..") throw new Error("Invalid GitHub repository.");
  const folder = path.join(parent ?? (await store.projectsFolder()).path, name);
  if (!existsSync(folder)) await cloneRepo(repo, folder);
  return folder;
}

/** Verify both a selected checkout and anything already at the clone location against its current origin. */
export async function checkoutFor(repo: string | null, location: ProjectLocation): Promise<string | { error: string }> {
  const root = "folder" in location ? await projectRoot(location.folder) : await cloned(repo, location.cloneIn);
  const actual = await repoOf(root, true);
  if (repo && actual !== repo) return { error: `That folder isn’t a checkout of ${repo.replace(/^github\.com\//, "")}.` };
  return root;
}

/**
 * A team's project set up here. Reuse the project at the chosen destination, even one removed from the app.
 * A new project keeps the team's id so the board stays where it is.
 */
export async function setUpHere(s: Session | null, team: string, id: string, location: ProjectLocation): Promise<{ projectId: string } | { error: string }> {
  const row = rows.find((r) => r.id === id && r.org_id === team && onList(r));
  if (!row) throw new Error("Project not found.");
  const where = await checkoutFor(row.repo, location);
  if (typeof where !== "string") return where;
  const projectId = await serialized(async () => {
    if (!rows.some((r) => r.id === id && r.org_id === team && onList(r))) throw new Error("Project not found.");
    const projects = await store.projects();
    const project = projects.find((p) => p.path === where) ?? projects.find((p) => p.id === row.id);
    if (project) {
      if (!project.removedAt && project.path !== where) throw new Error("The project folder changed. Try again.");
      delete project.removedAt;
      attachFolder(project, where);
    } else projects.push({ id: row.id, name: row.name, path: where, teams: [] });
    await store.saveProjects(projects);
    return project?.id ?? row.id;
  });
  await joinTeam(s, team, projectId);
  return { projectId };
}

/** The connected checkout replaces any remembered repository from a previous folder. */
export function attachFolder(project: StoredProject, root: string): void {
  delete project.detachedRepo;
  project.path = root;
}
