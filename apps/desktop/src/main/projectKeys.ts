import { canShareKey, type TeamProjectScope, type TeamKeyInfo, type Thread } from "../shared/types";
import type { EnvAccess } from "./agent/context";
import { cloudSession } from "./cloud";
import type { Session } from "./cloudSync";
import { store } from "./data";
import type { EnvVars } from "./envVars";
import type { Handlers } from "./ipc";
import { oneAtATime } from "./layout";
import { rowOf, teamProjects } from "./teamProjects";

const CHANGED = "The account, team or project changed. Open the project and try again.";
const UNAVAILABLE = "Couldn’t reach the team’s keys. Check your connection and try again.";
const CONFLICT = "This key changed or already exists. Check Environment variables in Project settings and try again.";
const write = oneAtATime();
/** Finish any in-flight save or scope change before discarding a deleted project's local variables. */
export const clearProjectKeys = (local: EnvVars, id: string) => write(() => local.clear(id));
type Team = Pick<TeamProjectScope, "teamId" | "userId">;

function sessionFor({ teamId, userId }: Team): Session {
  const session = cloudSession();
  if (!session || session.me.id !== userId || session.current !== teamId || !session.teams.some((t) => t.id === teamId)) throw new Error(CHANGED);
  return session;
}

/** Never pass server diagnostics through to tool results or IPC. They can include request data. */
async function result<T>(session: Session, team: Team, query: PromiseLike<{ data: T; error: null } | { error: { code: string } }>): Promise<T> {
  const response = await Promise.resolve(query).catch(() => null);
  if (session !== sessionFor(team)) throw new Error(CHANGED);
  if (!response) throw new Error(UNAVAILABLE);
  if (!response.error) return response.data;
  switch (response.error.code) {
    case "23505": throw new Error(CONFLICT);
    case "42501": throw new Error("You don’t have access to this team key.");
    case "22023": throw new Error("Check the key name and value. Shared keys must fit in 16 KB.");
    default: throw new Error(UNAVAILABLE);
  }
}

async function list(teamId: string, userId: string): Promise<TeamKeyInfo[]> {
  const team = { teamId, userId };
  const session = sessionFor(team);
  const keys: TeamKeyInfo[] = [];
  const size = 1000;
  for (let start = 0; ; start += size) {
    const rows = await result(session, team, session.client.rpc("list_project_keys", { p_org: teamId })
      .order("project_id").order("name").range(start, start + size - 1).abortSignal(AbortSignal.timeout(5000)));
    for (const row of rows) {
      const key: TeamKeyInfo = { projectId: row.project_id, name: row.name, version: row.version };
      const removed = teamProjects().find((p) => p.org_id === teamId && p.id === key.projectId && p.removed_at);
      if (removed) key.removedProject = removed.name;
      keys.push(key);
    }
    if (rows.length < size) return keys;
  }
}

const project = ({ teamId, projectId }: TeamProjectScope) => ({ p_org: teamId, p_project: projectId });

/** Called just before starting a command. Shared values are never written to a local cache. */
async function read(scope: TeamProjectScope) {
  const session = sessionFor(scope);
  return result(session, scope, session.client.rpc("read_project_keys", project(scope)).abortSignal(AbortSignal.timeout(5000)));
}

async function save(scope: TeamProjectScope, name: string, value: string, version: string | null) {
  if (!canShareKey(name)) throw new Error("Only credential names can be shared.");
  const session = sessionFor(scope);
  await result(session, scope, session.client.rpc("save_project_key", {
    ...project(scope), p_name: name, p_value: value, p_version: version,
  }));
}

async function remove(scope: TeamProjectScope, name: string, version: string) {
  const session = sessionFor(scope);
  await result(session, scope, session.client.rpc("remove_project_key", { ...project(scope), p_name: name, p_version: version }));
}

/** One checkout can belong to several teams. Re-resolve it before moving a key off this computer. */
async function checkProject(id: string, scope: TeamProjectScope) {
  const session = sessionFor(scope);
  const { row, stored } = await rowOf(scope.teamId, id);
  if (session !== sessionFor(scope) || !stored || row?.id !== scope.projectId) throw new Error(CHANGED);
}

const forProject = (scope: TeamProjectScope) => list(scope.teamId, scope.userId).then((keys) => keys.filter((k) => k.projectId === scope.projectId));

/** Finish writing the destination before removing the source. On a partial failure both copies remain visible. */
async function move(local: EnvVars, [id, scope, name, version]: Parameters<Handlers["changeKeyScope"]>) {
  await checkProject(id, scope);
  const exists = (await local.names(id)).includes(name);
  if (version === null) {
    if (!exists) throw new Error(CONFLICT);
    const value = await local.value(id, name);
    await checkProject(id, scope);
    await save(scope, name, value, null);
    await local.remove(id, name);
    return;
  }
  if (exists) throw new Error("A local key with this name already exists. Remove one of the two keys first.");
  const key = (await read(scope)).find((k) => k.name === name && k.version === version);
  if (!key) throw new Error(CONFLICT);
  await checkProject(id, scope);
  await local.set(id, name, key.value);
  await remove(scope, name, version);
}

export function keyHandlers(local: EnvVars, changed: () => void) {
  return {
    envVarNames: (id) => local.names(id),
    removeEnvVar: (id, name) => write(async () => {
      await local.remove(id, name);
      return local.names(id);
    }),
    teamKeys: list,
    changeKeyScope: (...args) => write(() => move(local, args).finally(changed)),
    removeTeamKey: (scope, name, version) => write(() => remove(scope, name, version).finally(changed)),
  } satisfies Partial<Handlers>;
}

/** Bind a turn to the saved chat, never a team chosen later in the sidebar. */
async function target(thread: Thread, id: string): Promise<TeamProjectScope | null> {
  const session = cloudSession();
  const teamId = thread.teamId;
  if (!session || !teamId || session.current !== teamId || (thread.creator && thread.creator.id !== session.me.id)) return null;
  const { row, stored } = await rowOf(teamId, id);
  if (!row || !stored || session !== cloudSession()) return null;
  return { teamId, userId: session.me.id, projectId: row.id };
}

/** Keep local commands working offline. Never fall back to storing a shared submission locally. */
export async function projectKeys(thread: Thread, local: EnvVars, changed: () => void): Promise<EnvAccess | null> {
  const id = thread.projectId;
  if (!id) return null;
  const scope = await target(thread, id);
  return {
    values: async () => {
      const vars = await local.values(id);
      if (!scope) return vars;
      const rows = await checkProject(id, scope).then(() => read(scope)).catch(() => []);
      for (const { name, value } of rows) if (canShareKey(name) && !Object.hasOwn(vars, name)) vars[name] = value;
      return vars;
    },
    request: async (name, suggested, replace) => {
      const here = (await local.names(id)).includes(name);
      if (here && !replace) return null;
      const keys = scope && canShareKey(name) ? await forProject(scope).catch(() => null) : null;
      const existing = keys?.find((key) => key.name === name);
      if (existing && !replace) return null;
      const team = scope && keys ? sessionFor(scope).teams.find((t) => t.id === scope.teamId) : null;
      return {
        options: team ? { scope: suggested, team: team.name } : { scope: "local" },
        save: (value, choice) => write(async () => {
          if (choice === "local") {
            const current = (await store.projects()).find((p) => p.id === id && !p.removedAt);
            if (!current) throw new Error(CHANGED);
            if (scope) await checkProject(id, scope);
            return local.set(id, name, value);
          }
          if (!scope || !team) throw new Error(CHANGED);
          const now = await store.thread(thread.id);
          if (!now || now.teamId !== scope.teamId || now.projectId !== id) throw new Error(CHANGED);
          await checkProject(id, scope);
          await save(scope, name, value, existing?.version ?? null);
          changed();
          if (here) await local.remove(id, name);
        }),
      };
    },
  };
}
