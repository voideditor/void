import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/supabase-js";
import { chatsOf, requestHistory } from "./remoteChats";
import { app } from "electron";
import { rmSync } from "node:fs";
import path from "node:path";
import type { CloudState, RemoteTask, Team } from "../shared/types";
import { cloudClient, currentAccount, ok, onAccountChange, registerDevice, type Cloud, type TaskRow } from "./account";
import { followInbox, registerInbox } from "./chatInbox";
import { installId, track, trackJoined } from "./analytics";
import { boardFound, boardKnownWhen } from "./boardKnown";
import { forgetSent, gitHubProjects, isSent, sendShared, sentRanks, why, type Deps, type Session } from "./cloudSync";
import { followBoard, readBoard, type Shared } from "./remoteBoard";
import { keptFile, readKept, type Kept } from "./cloudKept";
import { watchTranscript } from "./remoteWatch";
import { refreshSyncPlans } from "./teamSync";
import { rateDelay } from "./cloudLimits";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { inviteHandlers } from "./cloudInvites";
import { oneAtATime } from "./layout";
import { clearMemoryCache } from "./memoryCache";
import { forgetTeam, putOff, shareWith, sortTeams, type Sorted } from "./sharing";
import { noteSharing, setTeamSharing, sharingHandlers } from "./teamSharing";
import { moveSkillsUp } from "./skills";
import { readJson, writeJson } from "./store";
import { forgetDeleted, keepTeamProjects, listedRepos, placeProjects, readTeamProjects, teamProjects } from "./teamProjects";

// What's shared with the account's teams (orgs, to the database): this computer's shared tasks, sent as they change
// (cloudSync.ts), and others' in the team picked, followed live. Supabase's row level security says who
// reads and writes what.

/** A round of sharing every 1.5 s; for the checks (--mock-ai), as often as VOID_SHARE_EVERY_MS says (cloudSync.ts counts them). */
const EVERY = (process.argv.includes("--mock-ai") && Number(process.env.VOID_SHARE_EVERY_MS)) || 1500;

let session: Session | null = null;
let followed: ReturnType<typeof followBoard> | null = null;
let projectsChannel: RealtimeChannel | null = null;
let watched: ReturnType<typeof watchTranscript> | null = null;
let wanted: { taskId: string; chatIds: string[] } | null = null;
/** Others' shared tasks in the team picked, by id; their makers' names, by id; the team's projects, by repository (teamProjects.ts listedRepos). */
let board = { others: new Map<string, Shared>(), names: new Map<string, string>() };
export let projectByRepo = new Map<string, string>();
/** Two at once would follow a team's tasks twice, and Supabase keeps one channel per name (it refuses the second's callbacks). */
let accountVersion = 0;
const serial = oneAtATime();
const persist = oneAtATime();
const teamsWork = (work: () => Promise<void>, version = accountVersion) => serial(async () => {
  if (version === accountVersion) await work();
});

let kept: Kept | null = null;
let keeping: ReturnType<typeof setTimeout> | undefined;

const savedTeam = () => path.join(store.dir, "team.json");
const keptPath = () => keptFile(store.dir);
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
    const others = [...board.others.values()].filter((row) => !s.unshared?.includes(row.org_id));
    const now = { account: s.me.id, me: s.me, teams: s.teams, shared: s.shared ?? [], ...(s.unshared && { unshared: s.unshared }), current: s.current, names: [...board.names], others, projects: [...projectByRepo], teamProjects: teamProjects() };
    const snapshot = board;
    persist(async () => {
      if (snapshot !== board) return;
      await writeJson(keptPath(), now);
      // A sign-out may have removed the cache while its temporary file was being written.
      if (snapshot !== board) rmSync(keptPath(), { force: true });
    }).catch((err: unknown) => console.error("couldn't keep the cloud's state:", why(err)));
  }, 1000);
}

/** Signed in to an account with teams, the cloud reached: what a chat's AI reads its team's tasks with (teamChats.ts). */
export const cloudSession = (): Session | null => session;

/** The cloud's, as it's last said; till it's reached as the app starts, as it was last time (kept). */
export const cloudState = (): CloudState => {
  const known = session ?? kept;
  if (!known) return { available: false, me: null, teams: [], currentTeam: null };
  const sorted = session ? { shared: session.shared ?? [], ask: session.ask ?? null, ...(session.unshared && { unshared: session.unshared }) } : { cached: true, shared: kept?.shared ?? [], ...(kept?.unshared && { unshared: kept.unshared }) };
  return { available: true, me: known.me, teams: known.teams, currentTeam: known.current, ...sorted };
};

// None of a team whose owners keep it local (sharing.ts): its members' sessions aren't shown.
export const remoteTasks = (): RemoteTask[] =>
  [...board.others.values()].filter((row) => !(session ?? kept)?.unshared?.includes(row.org_id)).map((row) => ({
    id: row.id, teamId: row.org_id,
    projectId: projectByRepo.get(row.projects?.repo ?? "") ?? null,
    repo: row.projects?.repo ?? "",
    title: row.title,
    status: row.status,
    creatorId: row.creator_id, creatorName: board.names.get(row.creator_id) ?? "Someone",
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

/** The account's teams, every one, and which this computer shares with (sharing.ts): what's made in the others stays here. */
function sortedInto(s: Session, sorted: Sorted): void {
  noteSharing(s.unshared ? s : kept, sorted);
  trackJoined(s.me.id, sorted.teams);
  s.teams = sorted.teams;
  s.shared = sorted.shared;
  s.ask = sorted.ask;
  s.unshared = sorted.unshared;
}

const sortedTeams = async (client: Cloud, account: string): Promise<Sorted> => sortTeams(client, account, await readTeams(client));

/** Read and sorted again (a team made, shared with or put off). */
async function resort(s: Session): Promise<void> {
  const sorted = await sortedTeams(s.client, s.me.id);
  if (session !== s) return;
  sortedInto(s, sorted);
  changed();
}
/** As its turn comes, after the account's other team work (a team's sharing turned off here: teamSharing.ts). */
const resortInTurn = (s: Session) => teamsWork(async () => {
  if (s === session) await resort(s);
});
const restart = (): Promise<void> => teamsWork(startAgain);

let retryOpening: ReturnType<typeof setTimeout> | undefined;

function forgetBoard() {
  kept = null;
  board = { others: new Map(), names: new Map() };
  projectByRepo.clear();
  wanted = null;
  keepTeamProjects([]);
  rmSync(keptPath(), { force: true });
}

/** Stop using the old account synchronously. A switch or login already queued may be
 * waiting for a slow response, and the old account may no longer be reachable. The same account
 * in again (as the app starts, offline too) is no change: its board stays, reached as it was. */
function accountChanged(account?: string | null) {
  if (account && account === (session?.me.id ?? kept?.account)) return;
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
      // Nothing kept to show meanwhile, the window's loading till it's reached: again soon.
      retryOpening = setTimeout(() => void restart(), rateDelay(err) ?? (kept ? 30_000 : 3000));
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
  boardFound();
  followInbox(session);
  // A retry on focus with no previous or new session leaves the local board unchanged.
  if (previous || session) changed();
}

/**
 * Chats with no team (made before each took the team it was made in, or signed out): the team shown now's, so each board
 * shows a team's tasks alone. One that can't be (deleted meanwhile) never holds the board up.
 */
async function stampTeam(team: string, version: number): Promise<void> {
  const teamless = (await store.threads()).filter((t) => !t.teamId);
  for (const t of teamless) if (version === accountVersion) await store.update(t.id, (thread) => void (thread.teamId ??= team)).catch((err: unknown) => console.error("couldn't put a chat in its team:", why(err)));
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
  const sorted = await sortedTeams(client, account.id);
  const { teams } = sorted;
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
  sortedInto(s, sorted);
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

/** Skills made on this Mac for projects on the team's list now: up to it (skills.ts), each time its list may have changed. */
const skillsUp = (s: Session) => void moveSkillsUp(s).catch((err: unknown) => console.error("couldn't move skills to the team:", why(err)));

/** The team's list changed in the cloud (a teammate's added to it, say), or may have (the window's back): read again. */
async function relist(s: Session): Promise<void> {
  const before = JSON.stringify(teamProjects());
  await readTeamProjects(s);
  if (session !== s) return keepTeamProjects([]);
  await remap(s.current);
  if (JSON.stringify(teamProjects()) !== before) changed();
  skillsUp(s);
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
  const active = followBoard(s, team, initial, { ownRank, changed, revoked: accountChanged });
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
  skillsUp(s);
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

async function pick(s: Session, team: string): Promise<void> {
  if (s !== session || team === s.current) return;
  if (!s.teams.some((t) => t.id === team)) throw new Error("You’re not in that team.");
  await follow(s, team);
  changed();
}

/** Left or deleted: asked about again if it's joined again. */
async function gone(s: Session, team: string): Promise<void> {
  await forgetTeam(s.me.id, team);
  await restart();
}

/** Shared with now (the question's Share): the team shown's projects on its list, and its skills up, at once (sessions go up as they're sent). */
async function sharedNow(s: Session, team: string): Promise<void> {
  await resort(s);
  if (session !== s || s.current !== team) return;
  await listProjects(s, accountVersion);
  skillsUp(s);
}

/** Refresh each team's projects for Settings. Only window focus also refreshes the board and sync limits. */
const refreshTeams = (source: "focus" | "settings") => teamsWork(async () => {
  const s = session;
  if (!s) return source === "focus" ? startAgain() : undefined;
  if (source === "focus") refreshSyncPlans(s);
  const read = await sortedTeams(s.client, s.me.id).catch(() => null);
  if (!read || session !== s) return;
  // A team joined elsewhere that's shared with already (a session of the account's on it): shown, as it was. One that isn't is
  // asked about first (CloudState's ask), and shown once it's shared with.
  const joined = read.teams.find((t) => !s.teams.some((o) => o.id === t.id) && read.shared.includes(t.id));
  const same = JSON.stringify([read.teams, read.shared, read.ask]) === JSON.stringify([s.teams, s.shared, s.ask]);
  sortedInto(s, read);
  // Still show a newly joined team in Settings if loading its board fails.
  if (joined) return pick(s, joined.id).finally(() => { if (session === s) changed(); });
  if (s.current && !read.teams.some((o) => o.id === s.current)) {
    forgetBoard();
    return startAgain();
  }
  if (!same) changed();
  if (source === "focus") followed?.refresh();
  await relist(s);
});

export function registerCloud(deps: Deps) {
  kept = readKept(keptPath());
  board.names = new Map(kept?.names);
  projectByRepo = new Map(kept?.projects);
  keepTeamProjects(kept?.teamProjects ?? []);
  for (const row of kept?.others ?? []) if (row.org_id === kept?.current) board.others.set(row.id, row);
  onAccountChange(accountChanged);
  // Signed out, it isn't: the window has getting started, not a board, till someone's in. The checks have no cloud to wait for.
  boardKnownWhen(() => !!session || !!kept || !cloudClient());
  void restart().catch((err: unknown) => console.error("couldn't open the team's board:", why(err)));
  setInterval(() => void sendShared(session, deps), EVERY);
  app.on("browser-window-focus", () => void refreshTeams("focus").catch((err: unknown) => console.error("couldn't read the account's teams:", why(err))));
  return {
    ...registerInbox(need),
    refreshTeams: () => refreshTeams("settings"),
    switchTeam: (team) => teamsWork(() => pick(need(), team)),
    // Theirs alone, so nothing's shared with it till they invite someone (sharing.ts).
    createTeam: async (name) => {
      const s = need();
      const team = ok(await s.client.rpc("create_team", { name }));
      track("team_created");
      await teamsWork(async () => {
        if (s !== session) return;
        await resort(s);
        await pick(s, team);
      });
      return team;
    },
    // Share in the question asked as they invite someone to a team, or about one they've joined (ShareTeamDialog.tsx): its
    // owners' switch turned on, for everyone in it; from a server without it, this computer's own yes (sharing.ts).
    shareTeam: async (team) => {
      const s = need();
      if (!s.teams.some((t) => t.id === team)) throw new Error("You’re not in that team.");
      const already = s.shared?.includes(team);
      await (s.unshared ? setTeamSharing(s, team, true) : shareWith(s.me.id, team));
      if (!already) track("team_sharing_on");
      await teamsWork(async () => {
        if (s === session) await sharedNow(s, team);
      });
    },
    laterTeam: async (team) => {
      const s = need();
      await putOff(s.me.id, team);
      await teamsWork(async () => {
        if (s === session) await resort(s);
      });
      changed();
    },
    ...inviteHandlers(need),
    ...sharingHandlers(need, resortInTurn),
    teamMembers: async (team) =>
      ok(await need().client.rpc("org_members_of", { org: team })).map((r) => ({ userId: r.user_id, name: r.display_name || "Someone", githubLogin: r.github_login, role: r.role })),
    removeMember: async (team, person) => {
      ok(await need().client.rpc("remove_member", { org: team, person }));
    },
    leaveTeam: async (team) => {
      const s = need();
      ok(await s.client.rpc("leave_org", { org: team }));
      await gone(s, team);
    },
    // By one of its owners, while the account has another team (its sign-up one, shown or not): gone for everyone, with all of
    // it (delete_org).
    deleteTeam: async (team) => {
      const s = need();
      ok(await s.client.rpc("delete_org", { org: team }));
      await gone(s, team);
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
  } satisfies Partial<Handlers>;
}
