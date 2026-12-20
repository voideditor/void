import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/supabase-js";
import { chatsOf, requestHistory } from "./remoteChats";
import { app } from "electron";
import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { BOT_COLORS, type CloudState, type PrBot, type RemoteTask, type Team } from "../shared/types";
import { cloudClient, currentAccount, ok, onAccountChange, registerDevice, type Cloud, type TaskRow } from "./account";
import { followInbox, registerInbox } from "./chatInbox";
import { installId } from "./analytics";
import { existingProjectRow, forgetSent, gitHubProjects, isSent, projectRow, sendShared, sentRanks, why, type Deps, type Session } from "./cloudSync";
import { followBoard, readBoard, type Shared } from "./remoteBoard";
import { watchTranscript } from "./remoteWatch";
import { refreshSyncPlans } from "./teamSync";
import { rateDelay } from "./cloudLimits";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { APP_WEBSITE } from "./identity";
import { oneAtATime } from "./layout";
import { clearMemoryCache } from "./memoryCache";
import { readJson, writeJson } from "./store";
import { forgetDeleted, keepTeamProjects, listedRepos, placeProjects, readTeamProjects, teamProjects, type TeamProject } from "./teamProjects";

// What's shared with the account's teams (orgs, to the database): this computer's shared tasks, sent as they change
// (cloudSync.ts), and others' in the team picked, followed live. Supabase's row level security says who
// reads and writes what.

const JOIN = `${APP_WEBSITE}/join/`;
/** A round of sharing every 1.5 s; for the checks (--mock-ai), as often as VOID_SHARE_EVERY_MS says (cloudSync.ts counts them). */
const EVERY = (process.argv.includes("--mock-ai") && Number(process.env.VOID_SHARE_EVERY_MS)) || 1500;

let session: Session | null = null;
let followed: ReturnType<typeof followBoard> | null = null;
let projectsChannel: RealtimeChannel | null = null;
let watched: ReturnType<typeof watchTranscript> | null = null;
let wanted: { taskId: string; chatIds: string[] } | null = null;
/** Others' shared tasks in the team picked, by id; their makers' names, by id; the team's projects, by repository (teamProjects.ts listedRepos). */
let board = { others: new Map<string, Shared>(), names: new Map<string, string>() };
let projectByRepo = new Map<string, string>();
/** Two at once would follow a team's tasks twice, and Supabase keeps one channel per name (it refuses the second's callbacks). */
let accountVersion = 0;
const serial = oneAtATime();
const persist = oneAtATime();
const teamsWork = (work: () => Promise<void>, version = accountVersion) => serial(async () => {
  if (version === accountVersion) await work();
});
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
    const now = { account: s.me.id, me: s.me, teams: s.teams, current: s.current, names: [...board.names], others: [...board.others.values()], projects: [...projectByRepo], teamProjects: teamProjects() };
    const snapshot = board;
    persist(async () => {
      if (snapshot !== board) return;
      await writeJson(keptFile(), now);
      // A sign-out may have removed the cache while its temporary file was being written.
      if (snapshot !== board) rmSync(keptFile(), { force: true });
    }).catch((err: unknown) => console.error("couldn't keep the cloud's state:", why(err)));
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
  return known ? { available: true, me: known.me, teams: known.teams, currentTeam: known.current, ...(!session && { cached: true }) } : { available: false, me: null, teams: [], currentTeam: null };
};

export const remoteTasks = (): RemoteTask[] =>
  [...board.others.values()].map((row) => ({
    id: row.id, teamId: row.org_id,
    projectId: projectByRepo.get(row.projects?.repo ?? "") ?? null,
    repo: row.projects?.repo ?? "",
    title: row.title,
    status: row.status,
    creatorName: board.names.get(row.creator_id) ?? "Someone",
    ...(row.creator_id === (session ?? kept)?.me.id && { own: true }),
    canMessage: !!session && !!row.device_id && row.status !== "unassigned" && row.creator_id !== session.me.id,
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

function forgetBoard() {
  kept = null;
  board = { others: new Map(), names: new Map() };
  projectByRepo.clear();
  wanted = null;
  keepTeamProjects([]);
  rmSync(keptFile(), { force: true });
}

/** Stop using the old account synchronously. A switch or login already queued may be
 * waiting for a slow response, and the old account may no longer be reachable. */
function accountChanged() {
  const version = ++accountVersion;
  session = null;
  forgetSent(true);
  followInbox(null);
  clearTimeout(retryOpening);
  const stopped = unfollow();
  forgetBoard();
  changed();
  void serial(async () => {
    await stopped;
    if (version === accountVersion) await startAgain();
  });
}

async function startAgain(version = accountVersion): Promise<void> {
  const previous = session?.me.id ?? kept?.account;
  followInbox(null);
  session = null;
  clearTimeout(retryOpening);
  forgetSent(true);
  await unfollow();
  if (version !== accountVersion) return;
  // Null, unreached: offline, or the database without teams yet; nothing more's shared, and what was last shown stays (kept).
  const reached = await openSession(previous, version).then(
    (opened) => ({ opened }),
    (err: unknown) => {
      if (version !== accountVersion) return null;
      const delay = rateDelay(err);
      retryOpening = setTimeout(() => void restart(), delay ?? 30_000);
      console.error("couldn't read the account's teams:", why(err));
      return null;
    },
  );
  if (version !== accountVersion) return;
  session = reached?.opened ?? null;
  if (session) kept = null;
  if (session?.current) {
    await stampTeam(session.current, version);
    await watching(updateWatch);
  } else if (reached) forgetBoard();
  followInbox(session);
  // A retry on focus with no previous or new session leaves the local board unchanged.
  if (previous || session) changed();
}

/**
 * Chats with no team (made before each took the team it was made in, or signed out): the team shown now's, so each board
 * shows a team's tasks alone.
 */
async function stampTeam(team: string, version: number): Promise<void> {
  const teamless = (await store.threads()).filter((t) => !t.teamId);
  for (const t of teamless) if (version === accountVersion) await store.update(t.id, (thread) => void (thread.teamId ??= team));
  if (teamless.length > 0) emit("state:changed");
}

async function deviceOf(client: Cloud) {
  const lookup = async () => ok(await client.from("devices").select("id").eq("install_id", installId()).maybeSingle());
  // Account sign-in registers the installation in parallel. Never start an unbound host on first login.
  let device = await lookup();
  if (!device) {
    await registerDevice();
    device = await lookup();
    if (!device) throw new Error("Couldn’t register this device.");
  }
  return device.id;
}

async function openSession(previous: string | undefined, version: number): Promise<Session | null> {
  const client = cloudClient();
  const account = await currentAccount();
  if (!client || !account) return null;
  if (previous && account.id !== previous) forgetBoard();
  const profile = ok(await client.from("profiles").select("display_name").eq("id", account.id).maybeSingle());
  const teams = await readTeams(client);
  // The team picked last (org.json before teams were called teams).
  const pickedIn = (file: string) => readJson<{ current?: string }>(file).catch(() => null);
  const picked = ((await pickedIn(savedTeam())) ?? (await pickedIn(path.join(store.dir, "org.json"))))?.current;
  const s: Session = {
    client,
    me: { id: account.id, name: profile?.display_name || account.email?.split("@")[0] || "You" },
    teams,
    current: (teams.find((o) => o.id === picked) ?? teams.find((o) => o.role === "owner") ?? teams.at(0))?.id ?? null,
    device: await deviceOf(client),
  };
  await follow(s, s.current, version);
  return s;
}

/** One of this computer's shared tasks as the cloud has it: its rank, as the team dragged it, kept here too. */
function ownRank({ id, rank }: Pick<TaskRow, "id" | "rank">): void {
  if (!rank || sentRanks.get(id) === rank) return;
  sentRanks.set(id, rank);
  store.update(id, (thread) => void (thread.rank = rank)).then(changed, () => {});
}

/** Its tasks stay shown till another team's (or the same, again) are read in their place: nothing's ever shown gone a while. */
async function unfollow(): Promise<void> {
  clearMemoryCache();
  const active = followed, projects = projectsChannel;
  followed = null;
  projectsChannel = null;
  await Promise.all([active?.stop(), projects?.unsubscribe(), watching(updateWatch)]);
}

/** The account's teams' projects read, those here sorted into teams (teamProjects.ts); not reached, as they were. */
const listProjects = (s: Session, version: number) => readTeamProjects(s)
  .then(async () => { if (version === accountVersion) await placeProjects(s); })
  .catch((err: unknown) => console.error("couldn't read the teams' projects:", why(err)));

/** Projects here or on the team's list changed: their repositories mapped again, for teammates' tasks. */
async function remap(team: string | null): Promise<void> {
  if (team) {
    const projects = await gitHubProjects();
    if (team !== (session?.current ?? kept?.current)) return;
    if (session) forgetDeleted(session, board.others);
    projectByRepo = listedRepos(team, projects);
  }
  keepSoon();
}

/** Projects here changed (added, set up, renamed or deleted). */
export const projectsChanged = (): Promise<void> => remap(session?.current ?? kept?.current ?? null);

/** The team's list changed in the cloud (a teammate's added to it, say), or may have (the window's back): read again. */
async function relist(s: Session): Promise<void> {
  const before = JSON.stringify(teamProjects());
  await readTeamProjects(s);
  if (session !== s) return keepTeamProjects([]);
  await remap(s.current);
  if (JSON.stringify(teamProjects()) !== before) changed();
}

/** Read before replacing the active board. A failed switch leaves both the previous team
 * and its subscription intact. No previous team's rows can be cached under the new id. */
async function follow(s: Session, team: string | null, version = accountVersion): Promise<void> {
  if (!team || version !== accountVersion) return;
  const [initial, projects] = await Promise.all([readBoard(s.client, team), gitHubProjects()]);
  if (version !== accountVersion) return;
  await listProjects({ ...s, current: team }, version);
  if (version !== accountVersion) return keepTeamProjects([]);
  if (team !== s.current) {
    await writeJson(savedTeam(), { current: team });
    await unfollow();
    if (version !== accountVersion) return;
    s.current = team;
    forgetSent(false);
  }
  projectByRepo = listedRepos(team, projects);
  const active = followBoard(s, team, initial, { ownRank, changed, botsChanged, revoked: accountChanged });
  followed = active;
  board = active.board;
  // Keep project reads in the same queue as team switches, including on reconnect.
  const relisted = () => void teamsWork(async () => {
    if (followed === active) await relist(s);
  }).catch((err: unknown) => console.error("couldn't read the team's projects:", why(err)));
  projectsChannel = s.client.channel(`projects:${team}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "projects", filter: `org_id=eq.${team}` }, relisted)
    .subscribe((status) => {
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) relisted();
    });
}

/**
 * Where tasks are on their boards, as they were dragged: the shared ones' (this computer's, once they're up, and the team's),
 * in the cloud. set_task_ranks takes any task of a team the user's in, whoever made it.
 */
export async function setRanks(ranks: { id: string; rank: string }[]): Promise<void> {
  const s = session;
  const { others } = board;
  const up = ranks.filter(({ id }) => others.has(id) || isSent(id));
  if (!s || up.length === 0) return;
  ok(await s.client.rpc("set_task_ranks", { ranks: up }));
  if (others !== board.others) return;
  for (const { id, rank } of up) {
    const row = others.get(id);
    if (row) others.set(id, { ...row, rank });
    else sentRanks.set(id, rank);
  }
}

const watching = oneAtATime();
async function updateWatch() {
  const old = watched;
  watched = null;
  await old?.stop();
  if (!session || !followed || !wanted || !board.others.has(wanted.taskId)) return;
  const { taskId, chatIds } = wanted;
  watched = watchTranscript(session.client, taskId, chatIds, () => emit("cloud:task-changed", taskId));
}

async function remoteTask(id: string, scope?: { teamId: string; userId: string }) {
  const current = board;
  const s = session;
  if (scope && (!s || scope.userId !== s.me.id || scope.teamId !== s.current || current.others.get(id)?.org_id !== scope.teamId))
    throw new Error("This team session is unavailable. Try again when connected.");
  if (!s || !current.others.has(id)) return [];
  const load = () => chatsOf(s, id, current.names);
  const chats = await (watched?.taskId === id ? watched.read(load) : load());
  return board === current && current.others.has(id) && session === s ? chats : [];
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
  if (s !== session || team === s.current) return;
  if (!s.teams.some((t) => t.id === team)) throw new Error("You’re not in that team.");
  await follow(s, team);
  changed();
}

/** Refresh each team's projects for Settings. Only window focus also refreshes the board and sync limits. */
const refreshTeams = (source: "focus" | "settings") => teamsWork(async () => {
  const s = session;
  if (!s) return source === "focus" ? startAgain() : undefined;
  if (source === "focus") refreshSyncPlans(s);
  const read = await readTeams(s.client).catch(() => null);
  if (!read || session !== s) return;
  const joined = read.find((t) => !s.teams.some((o) => o.id === t.id));
  const same = JSON.stringify(read) === JSON.stringify(s.teams);
  s.teams = read;
  // Still show a newly joined team in Settings if loading its board fails.
  if (joined) return follow(s, joined.id).finally(() => { if (session === s) changed(); });
  if (!read.some((o) => o.id === s.current)) {
    forgetBoard();
    return startAgain();
  }
  if (!same) changed();
  if (source === "focus") followed?.refresh();
  await relist(s);
});

export function registerCloud(deps: Deps) {
  kept = readKept();
  board.names = new Map(kept?.names);
  projectByRepo = new Map(kept?.projects);
  keepTeamProjects(kept?.teamProjects ?? []);
  for (const row of kept?.others ?? []) if (row.org_id === kept?.current) board.others.set(row.id, row);
  onAccountChange(accountChanged);
  void restart();
  setInterval(() => void sendShared(session, deps), EVERY);
  app.on("browser-window-focus", () => void refreshTeams("focus").catch((err: unknown) => console.error("couldn't read the account's teams:", why(err))));
  return {
    ...registerInbox(need),
    refreshTeams: () => refreshTeams("settings"),
    switchTeam: (team) => teamsWork(() => pick(need(), team)),
    createTeam: async (name) => {
      const s = need();
      const team = ok(await s.client.rpc("create_team", { name }));
      await teamsWork(async () => {
        if (s !== session) return;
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
    remoteTask,
    declinedMessages: (chatId, conversation) => requestHistory(session, { chatId, conversation }, board.names),
    watchRemoteTask: (taskId, chatIds) => watching(async () => {
      wanted = taskId ? { taskId, chatIds } : null;
      await updateWatch();
    }),
    bots: botsOf,
    deleteBot,
  } satisfies Partial<Handlers>;
}
