import type { RealtimeChannel, RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import type { UIMessage } from "ai";
import { app } from "electron";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { BOT_COLORS, type CloudState, type Message, type PrBot, type RemoteChat, type RemoteTask, type Team } from "../shared/types";
import { cloudClient, currentAccount, ok, onAccountChange, type Cloud, type TaskRow } from "./account";
import { installId } from "./analytics";
import { existingProjectRow, forgetSent, gitHubProjects, isSent, projectRow, sendShared, sentRanks, why, type Deps, type Session } from "./cloudSync";
import { refreshSyncPlans } from "./teamSync";
import { rateDelay } from "./cloudLimits";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { oneAtATime } from "./layout";
import { clearMemoryCache, retainMemoryProjects } from "./memoryCache";
import { readJson, writeJson } from "./store";
import { keepTeamProjects, listedRepos, placeProjects, readTeamProjects, teamProjects, type TeamProject } from "./teamProjects";

// What's shared with the account's teams (orgs, to the database): this computer's shared tasks, sent as they change
// (cloudSync.ts), and others' in the team picked, followed live and shown read only. Supabase's row level security says who
// reads and writes what.

const JOIN = "https://void-dispatch.com/join/";
/** A round of sharing every 1.5 s; for the checks (--mock-ai), as often as VOID_SHARE_EVERY_MS says (cloudSync.ts counts them). */
const EVERY = (process.argv.includes("--mock-ai") && Number(process.env.VOID_SHARE_EVERY_MS)) || 1500;

type Shared = TaskRow & { projects: { repo: string } | null };

let session: Session | null = null;
let tasksChannel: RealtimeChannel | null = null;
let projectsChannel: RealtimeChannel | null = null;
let watched: { taskId: string; channel: RealtimeChannel } | null = null;
/** Others' shared tasks in the team picked, by id; their makers' names, by id; the team's projects, by repository (teamProjects.ts listedRepos). */
const others = new Map<string, Shared>();
let names = new Map<string, string>();
let projectByRepo = new Map<string, string>();
/** Two at once would follow a team's tasks twice, and Supabase keeps one channel per name (it refuses the second's callbacks). */
const teamsWork = oneAtATime();
let botsTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * What the cloud last said (cloud.json): who's signed in, their teams, the team's names and its members' shared tasks. Read
 * as the app starts, before its window, it's what the board first shows, till the cloud's reached and says again: so nothing
 * on it changes as it is (whose a task is, the team switcher, a teammate's tasks), unless the cloud has changed.
 */
interface Kept {
  account: string;
  me: { id: string; name: string };
  teams: Team[];
  current: string | null;
  names: [string, string][];
  others: Shared[];
  projects: [string, string][];
  teamProjects: TeamProject[];
}
let kept: Kept | null = null;
let keeping: ReturnType<typeof setTimeout> | undefined;

const keptFile = () => path.join(store.dir, "cloud.json");
const savedTeam = () => path.join(store.dir, "team.json");
const changed = () => {
  emit("state:changed");
  keepSoon();
};

function need(): Session {
  if (!session) throw new Error("Sign in to share with your team.");
  return session;
}

/** Kept for the next start, a second after the cloud last changed what's shown of it. */
function keepSoon(): void {
  clearTimeout(keeping);
  keeping = setTimeout(() => {
    const s = session;
    if (!s) return;
    const now = { account: s.me.id, me: s.me, teams: s.teams, current: s.current, names: [...names], others: [...others.values()], projects: [...projectByRepo], teamProjects: teamProjects() };
    writeJson(keptFile(), now).catch((err: unknown) => console.error("couldn't keep the cloud's state:", why(err)));
  }, 1000);
}

/** As it was kept; null with none (never signed in here, or signed out since), or one not as it's written. */
function readKept(): Kept | null {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own file, as keepSoon wrote it (checked just below)
    const read = JSON.parse(readFileSync(keptFile(), "utf8")) as Partial<Kept> | null;
    if (!read?.account || !read.me?.id || !Array.isArray(read.teams) || !Array.isArray(read.names) || !Array.isArray(read.others) || !Array.isArray(read.projects)) return null;
    const listed = Array.isArray(read.teamProjects) ? read.teamProjects : [];
    return { account: read.account, me: read.me, teams: read.teams, current: read.current ?? null, names: read.names, others: read.others, projects: read.projects, teamProjects: listed };
  } catch {
    return null;
  }
}

/** Signed in to an account with teams, the cloud reached: what a chat's AI reads its team's tasks with (teamChats.ts). */
export const cloudSession = (): Session | null => session;

/** The cloud's, as it's last said; till it's reached as the app starts, as it was last time (kept). */
export const cloudState = (): CloudState => {
  const known = session ?? kept;
  return known ? { available: true, me: known.me, teams: known.teams, currentTeam: known.current } : { available: false, me: null, teams: [], currentTeam: null };
};

export const remoteTasks = (): RemoteTask[] =>
  [...others.values()].map((row) => ({
    id: row.id,
    projectId: projectByRepo.get(row.projects?.repo ?? "") ?? null,
    repo: row.projects?.repo ?? "",
    title: row.title,
    status: row.status,
    creatorName: names.get(row.creator_id) ?? "Someone",
    prNumber: row.pr_number,
    prUrl: row.pr_url,
    // As its creator's app made it (cloudSync.ts); a row without it, when it last changed.
    createdAt: Date.parse(row.created_at) || Date.parse(row.updated_at),
    updatedAt: Date.parse(row.updated_at),
    rank: row.rank,
  }));

const readTeams = async (client: Cloud): Promise<Team[]> => ok(await client.rpc("my_orgs"));
const restart = (): Promise<void> => teamsWork(startAgain);

let retryOpening: ReturnType<typeof setTimeout> | undefined;

async function startAgain(): Promise<void> {
  clearTimeout(retryOpening);
  await unfollow();
  // Another account's, perhaps: all of it's sent again, to what it can see.
  forgetSent(true);
  // Null, unreached: offline, or the database without teams yet; nothing more's shared, and what was last shown stays (kept).
  const reached = await openSession().then(
    (opened) => ({ opened }),
    (err: unknown) => {
      const delay = rateDelay(err);
      retryOpening = setTimeout(() => void restart(), delay ?? 30_000);
      console.error("couldn't read the account's teams:", why(err));
      return null;
    },
  );
  session = reached?.opened ?? null;
  if (session) kept = null;
  if (session?.current) await stampTeam(session.current);
  // Signed out: nothing of the cloud shown, nor kept for next time.
  else if (reached) {
    kept = null;
    others.clear();
    names = new Map();
    keepTeamProjects([]);
    rmSync(keptFile(), { force: true });
  }
  changed();
}

/**
 * Chats with no team (made before each took the team it was made in, or signed out): the team shown now's, so each board
 * shows a team's tasks alone.
 */
async function stampTeam(team: string): Promise<void> {
  const teamless = (await store.threads()).filter((t) => !t.teamId);
  for (const t of teamless) await store.update(t.id, (thread) => void (thread.teamId ??= team));
  if (teamless.length > 0) emit("state:changed");
}

async function openSession(): Promise<Session | null> {
  const client = cloudClient();
  const account = await currentAccount();
  if (!client || !account) return null;
  const profile = ok(await client.from("profiles").select("display_name").eq("id", account.id).maybeSingle());
  const teams = await readTeams(client);
  // The team picked last (org.json before teams were called teams).
  const pickedIn = (file: string) => readJson<{ current?: string }>(file).catch(() => null);
  const picked = ((await pickedIn(savedTeam())) ?? (await pickedIn(path.join(store.dir, "org.json"))))?.current;
  const device = ok(await client.from("devices").select("id").eq("install_id", installId()).maybeSingle());
  const s: Session = {
    client,
    me: { id: account.id, name: profile?.display_name || account.email?.split("@")[0] || "You" },
    teams,
    current: (teams.find((o) => o.id === picked) ?? teams.find((o) => o.role === "owner") ?? teams.at(0))?.id ?? null,
    device: device?.id ?? null,
  };
  await follow(s);
  return s;
}

async function readNames(client: Cloud, team: string): Promise<void> {
  names = new Map(ok(await client.rpc("org_members_of", { org: team })).map((m) => [m.user_id, m.display_name || "Someone"]));
}

/** This computer's own: shown from its chats, not from the cloud. */
const mine = (s: Session, row: Pick<TaskRow, "creator_id" | "device_id">) => row.creator_id === s.me.id && (row.device_id === s.device || row.device_id === null);
const sharedRows = ({ client }: Session) => client.from("tasks").select("*, projects(repo)");

/** One of this computer's shared tasks as the cloud has it: its rank, as the team dragged it, kept here too. */
function ownRank({ id, rank }: Pick<TaskRow, "id" | "rank">): void {
  if (!rank || sentRanks.get(id) === rank) return;
  sentRanks.set(id, rank);
  store.update(id, (thread) => void (thread.rank = rank)).then(changed, () => {});
}

/** Its tasks stay shown till another team's (or the same, again) are read in their place: nothing's ever shown gone a while. */
async function unfollow(): Promise<void> {
  clearMemoryCache();
  await Promise.all([tasksChannel?.unsubscribe(), projectsChannel?.unsubscribe()]);
  tasksChannel = null;
  projectsChannel = null;
}

/** The account's teams' projects read, those here sorted into teams (teamProjects.ts); not reached, as they were. */
const listProjects = (s: Session) => readTeamProjects(s).then(() => placeProjects(s)).catch((err: unknown) => console.error("couldn't read the teams' projects:", why(err)));

/** Projects here or on the team's list changed: their repositories mapped again, for teammates' tasks. */
async function remap(team: string | null): Promise<void> {
  if (team) projectByRepo = listedRepos(team, await gitHubProjects());
  keepSoon();
}

/** Projects here changed (added, set up, renamed, taken off a list), for the boards: teammates' tasks are shown on them. */
export const projectsChanged = (): Promise<void> => remap(session?.current ?? kept?.current ?? null);

/** The team's list changed in the cloud (a teammate's added to it, say), or may have (the window's back): read again. */
async function relist(s: Session): Promise<void> {
  const before = JSON.stringify(teamProjects());
  await readTeamProjects(s);
  await remap(s.current);
  if (JSON.stringify(teamProjects()) !== before) {
    retainMemoryProjects(s, new Set(teamProjects().filter((row) => row.org_id === s.current && !row.removed_at).map((row) => row.id)));
    changed();
  }
}

async function follow(s: Session): Promise<void> {
  const team = s.current;
  if (!team) return;
  const [, projects] = await Promise.all([readNames(s.client, team), gitHubProjects(), listProjects(s)]);
  projectByRepo = listedRepos(team, projects);
  const rows = ok(await sharedRows(s).eq("org_id", team).is("deleted_at", null));
  others.clear();
  for (const row of rows) {
    if (!mine(s, row)) others.set(row.id, row);
    else ownRank(row);
  }
  const taskChanged = (payload: RealtimePostgresChangesPayload<TaskRow>) => {
    if (payload.eventType === "DELETE" || payload.new.deleted_at) {
      const id = payload.eventType === "DELETE" ? payload.old.id : payload.new.id;
      if (id && others.delete(id)) changed();
    } else if (mine(s, payload.new)) ownRank(payload.new);
    else readShared(s, team, payload.new.id).catch((err: unknown) => console.error("couldn't follow a shared task:", why(err)));
  };
  tasksChannel = s.client
    .channel(`tasks:${team}`)
    .on<TaskRow>("postgres_changes", { event: "*", schema: "public", table: "tasks", filter: `org_id=eq.${team}` }, taskChanged)
    // Unfiltered: the database can't filter by what's gone.
    .on<TaskRow>("postgres_changes", { event: "DELETE", schema: "public", table: "tasks" }, taskChanged)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pr_bot_runs" }, botsChanged)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pr_bot_runs" }, botsChanged)
    .on("postgres_changes", { event: "*", schema: "public", table: "pr_bots", filter: `org_id=eq.${team}` }, botsChanged)
    .subscribe();
  // Its own channel: one refused (the table not followed live yet) refuses none of the tasks'.
  const relisted = () => void relist(s).catch((err: unknown) => console.error("couldn't read the team's projects:", why(err)));
  projectsChannel = s.client.channel(`projects:${team}`).on("postgres_changes", { event: "*", schema: "public", table: "projects", filter: `org_id=eq.${team}` }, relisted).subscribe();
}

/** A teammate's task, changed: read whole for its repository, a new member's name with it. */
async function readShared(s: Session, team: string, id: string): Promise<void> {
  const row = ok(await sharedRows(s).eq("id", id).maybeSingle());
  if (!row) return;
  if (!names.has(row.creator_id)) await readNames(s.client, team);
  others.set(row.id, row);
  changed();
}

/**
 * Where tasks are on their boards, as they were dragged: the shared ones' (this computer's, once they're up, and the team's),
 * in the cloud. set_task_ranks takes any task of a team the user's in, whoever made it.
 */
export async function setRanks(ranks: { id: string; rank: string }[]): Promise<void> {
  const s = session;
  const up = ranks.filter(({ id }) => others.has(id) || isSent(id));
  if (!s || up.length === 0) return;
  ok(await s.client.rpc("set_task_ranks", { ranks: up }));
  for (const { id, rank } of up) {
    const row = others.get(id);
    if (row) others.set(id, { ...row, rank });
    else sentRanks.set(id, rank);
  }
}

/** Anyone in the team could have written it: only parts that look like parts, their words words. */
const isPart = (p: unknown): p is UIMessage["parts"][number] =>
  typeof p === "object" && p !== null && "type" in p && typeof p.type === "string" && (p.type !== "text" || ("text" in p && typeof p.text === "string"));

async function chatsOf(taskId: string): Promise<RemoteChat[]> {
  if (!session) return [];
  const { client } = session;
  const chats = ok(await client.from("task_chats").select("id, kind, ordinal, title").eq("task_id", taskId).order("ordinal"));
  if (chats.length === 0) return [];
  const rows = ok(await client.from("messages").select("id, chat_id, seq, role, parts, created_at").in("chat_id", chats.map((c) => c.id)).order("seq"));
  const messageOf = (r: (typeof rows)[number]): Message => {
    const parts = (Array.isArray(r.parts) ? r.parts : []).filter(isPart);
    const text = parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
    return { id: r.id, role: r.role === "user" || r.role === "app" ? "user" : "assistant", ...(r.role === "app" && { app: true }), text, parts, createdAt: Date.parse(r.created_at) };
  };
  return chats.map((chat) => ({ ...chat, messages: rows.filter((r) => r.chat_id === chat.id).map(messageOf) }));
}

async function watch(taskId: string | null): Promise<void> {
  if (watched?.taskId === taskId) return;
  await watched?.channel.unsubscribe();
  watched = null;
  if (!session || !taskId) return;
  const { client } = session;
  const told = () => emit("cloud:task-changed", taskId);
  const channel = client.channel(`task:${taskId}`);
  for (const { id } of ok(await client.from("task_chats").select("id").eq("task_id", taskId))) {
    channel.on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `chat_id=eq.${id}` }, told);
  }
  channel.on("postgres_changes", { event: "*", schema: "public", table: "task_chats", filter: `task_id=eq.${taskId}` }, told);
  watched = { taskId, channel: channel.subscribe() };
}

/** The project's in the team picked, made there if need be (`make`); else, not made by looking (a project the team hasn't got has nothing shared and no bots), null. */
async function cloudProjectOf(projectId: string, make: boolean): Promise<{ s: Session; team: string; id: string } | null> {
  const s = session;
  const found = (await gitHubProjects()).find(({ project }) => project.id === projectId);
  if (!s?.current || !found) return null;
  const team = s.current;
  const id = make ? await projectRow(s, team, found.repo, found.project.name) : await existingProjectRow(s, team, found.repo);
  return id ? { s, team, id } : null;
}

async function botsOf(projectId: string): Promise<PrBot[]> {
  const project = await cloudProjectOf(projectId, false);
  if (!project) return [];
  const rows = ok(await project.s.client.from("pr_bots").select("id, name, color, system_prompt, enabled").eq("project_id", project.id).order("created_at"));
  return rows.map((r) => ({ id: r.id, name: r.name, color: r.color, systemPrompt: r.system_prompt, enabled: r.enabled }));
}

/** A PR reviewer's bot in the team's cloud: none's made while that's off (repoReviewers.ts makes each one that runs here). */
export async function newBot(projectId: string, name: string, instructions: string): Promise<string> {
  const taken = new Set((await botsOf(projectId)).map((b) => b.color));
  const color = BOT_COLORS.find((c) => !taken.has(c)) ?? BOT_COLORS[0];
  if (!session?.current) throw new Error("Can’t reach Void’s servers right now, so the bot can’t be saved.");
  const project = await cloudProjectOf(projectId, true);
  if (!project) throw new Error("Review bots review pull requests on GitHub, and this project’s folder has no GitHub remote.");
  const bot = { name: name.trim().slice(0, 60) || `${color} bot`, color, system_prompt: instructions.trim() || "Review the pull request.", enabled: true };
  const saved = await project.s.client.from("pr_bots").insert({ ...bot, project_id: project.id, org_id: project.team }).select("id").single();
  if (saved.error?.code === "23505") throw new Error(`Another of this project’s bots is ${color}: pick another color.`);
  botsChanged();
  return ok(saved).id;
}

/** What a bot checks, changed on its page (A bot). */
export async function setBotInstructions(botId: string, instructions: string): Promise<void> {
  ok(await need().client.from("pr_bots").update({ system_prompt: instructions.trim() || "Review the pull request." }).eq("id", botId));
  botsChanged();
}

export async function deleteBot(botId: string): Promise<void> {
  ok(await need().client.from("pr_bots").delete().eq("id", botId));
  botsChanged();
}

/** The windows read the bots again, once for a burst of changes. */
function botsChanged(): void {
  botsTimer ??= setTimeout(() => {
    botsTimer = null;
    emit("cloud:bots-changed");
  }, 500);
}

async function pick(s: Session, team: string): Promise<void> {
  s.current = team;
  forgetSent(false);
  await writeJson(savedTeam(), { current: team });
  await unfollow();
  await follow(s);
  changed();
}

/** As a window comes back (an invite accepted in the browser, say): a team joined is shown; out of the one shown, it starts again. */
const refreshTeams = (): Promise<void> =>
  teamsWork(async () => {
    const s = session;
    if (!s) return startAgain();
    refreshSyncPlans(s);
    const read = await readTeams(s.client).catch(() => null);
    if (!read) return;
    const joined = read.find((t) => !s.teams.some((o) => o.id === t.id));
    const same = JSON.stringify(read) === JSON.stringify(s.teams);
    s.teams = read;
    if (joined) await pick(s, joined.id);
    else if (!read.some((o) => o.id === s.current)) await startAgain();
    else if (!same) changed();
    if (!joined && session === s) await relist(s);
  });

export function registerCloud(deps: Deps) {
  kept = readKept();
  names = new Map(kept?.names);
  projectByRepo = new Map(kept?.projects);
  keepTeamProjects(kept?.teamProjects ?? []);
  for (const row of kept?.others ?? []) others.set(row.id, row);
  onAccountChange(() => void restart());
  void restart();
  setInterval(() => void sendShared(session, deps), EVERY);
  app.on("browser-window-focus", () => void refreshTeams().catch((err: unknown) => console.error("couldn't read the account's teams:", why(err))));
  return {
    switchTeam: async (team) => {
      if (!session?.teams.some((o) => o.id === team)) throw new Error("You’re not in that team.");
      await teamsWork(async () => {
        if (session) await pick(session, team);
      });
    },
    createTeam: async (name) => {
      const team = ok(await need().client.rpc("create_team", { name }));
      await teamsWork(async () => {
        const s = need();
        s.teams = await readTeams(s.client);
        await pick(s, team);
      });
      return team;
    },
    inviteLink: async (team) => JOIN + ok(await need().client.rpc("invite_link", { org: team })),
    resetInvite: async (team) => JOIN + ok(await need().client.rpc("reset_invite", { org: team })),
    teamMembers: async (team) =>
      ok(await need().client.rpc("org_members_of", { org: team })).map((r) => ({ userId: r.user_id, name: r.display_name || "Someone", githubLogin: r.github_login, role: r.role })),
    removeMember: async (team, person) => {
      ok(await need().client.rpc("remove_member", { org: team, person }));
    },
    leaveTeam: async (team) => {
      ok(await need().client.rpc("leave_org", { org: team }));
      await restart();
    },
    // By one of its owners, while the account has another team: gone for everyone, with all of it (delete_org).
    deleteTeam: async (team) => {
      ok(await need().client.rpc("delete_org", { org: team }));
      await restart();
    },
    renameTeam: async (team, name) => {
      const s = need();
      ok(await s.client.rpc("rename_org", { org: team, name }));
      s.teams = s.teams.map((o) => (o.id === team ? { ...o, name } : o));
      changed();
    },
    remoteTask: chatsOf,
    watchRemoteTask: watch,
    bots: botsOf,
    deleteBot,
  } satisfies Partial<Handlers>;
}
