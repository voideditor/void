import { existsSync, realpathSync } from "node:fs";
import { access } from "node:fs/promises";
import path from "node:path";
import type { FileUIPart } from "ai";
import { shareNext } from "../shared/shareNext";
import { isHiddenChat, NO_PROJECT, type AppState, type ClosedBackgroundAgent, type Message, type Project, type Steer, type ThreadInfo, type WorkItem, type Worktree } from "../shared/types";
import { backgroundWork } from "./agent/agents";
import { currentAccount } from "./account";
import { interrupt, replyingThreads, replyStarts, replyTo, steeringThreads, stoppingThreads } from "./ai";
import { runningSubagents } from "./backgroundChats";
import { isAppsWorktree } from "./backgroundWorktrees";
import { firstBoard } from "./boardKnown";
import { repoDefaultBranch } from "./branches";
import { cloudState, projectByRepo, remoteTasks } from "./cloud";
import { teammateRequests } from "./chatInbox";
import { projectRepo, repoOf } from "./cloudSync";
import { store } from "./data";
import { archivedFrom, shownWorktreesOf } from "./git";
import { forgetPullRequests } from "./github";
import { appWindow, emit, stateAnswer } from "./ipc";
import { lastKnown } from "./lastKnown";
import { arrange, inPlaces, serialized } from "./layout";
import { appMessage } from "./messages";
import * as repoReviewers from "./repoReviewers";
import { pendingRequests } from "./requests";
import * as reviewRuns from "./reviewRuns";
import { addSteer, appendSteers, steerOf } from "./steering";
import type { Layout, StoredProject } from "./store";
import { stopTasksOf, workOf } from "./tasks";
import * as teamPrBots from "./teamPrBots";
import { listedIn, teamProjects, type Listed } from "./teamProjects";

/** Each chat's background commands and background agents, its commands first, as its Background tab lists them. */
function withBackground(commands: Record<string, WorkItem[]>, agents: Record<string, WorkItem[]>): Record<string, WorkItem[]> {
  const work = { ...commands };
  for (const [chat, items] of Object.entries(agents)) work[chat] = [...(work[chat] ?? []), ...items];
  return work;
}

/** The background agents closed on their own among `threads` (ClosedBackgroundAgent), those `shown` alone: not one closed with its parent. */
function closedAlone(threads: ThreadInfo[], shown: (thread: ThreadInfo) => boolean): ClosedBackgroundAgent[] {
  const closed = new Set(threads.flatMap((t) => (t.archivedAt ? [t.id] : [])));
  return threads.flatMap((t) => {
    if (t.role !== "background" || !t.archivedAt || (t.parentId && closed.has(t.parentId)) || !shown(t)) return [];
    return [{ id: t.id, title: t.title, projectId: t.projectId, worktreeLabel: t.worktreeLabel, archivedAt: t.archivedAt }];
  });
}

/** What's at a project's folder: git's worktrees (shownWorktreesOf), and whether it's there. (existsSync would hold up the app.) */
async function folderAt(dir: string) {
  const found = await shownWorktreesOf(dir);
  return { ...found, there: await access(dir).then(() => true, () => false) };
}
type Folder = Awaited<ReturnType<typeof folderAt>>;
const NO_FOLDER: Folder = { git: false, worktrees: [], there: false };

/**
 * A project's worktrees in the sidebar: git's (not the repo's own checkout, unless chats are in it, nor a PR review's or a
 * background agent's own: isAppsWorktree), and any a chat still points at after git forgot them (not a review chat's, gone once
 * it's done). Archived: marked so, or its folder moved into .archived beside where it was (the path it goes back to), unless
 * another's there now.
 */
function projectWorktrees(project: StoredProject, threads: ThreadInfo[], layout: Layout, found: Folder) {
  const { git } = found;
  const worktrees = found.worktrees.filter((w) => !isAppsWorktree(w.path));
  const away = new Set<string>();
  const taken = new Set<string>();
  for (const w of worktrees) {
    const from = archivedFrom(w.path);
    if (!from) continue;
    if (worktrees.some((other) => other.path === from)) taken.add(from);
    else w.path = from;
    away.add(w.path);
  }
  const chats = threads.filter((t) => t.projectId === project.id && !isHiddenChat(t));
  for (const t of chats) {
    if (t.worktreePath !== null && !worktrees.some((w) => w.path === t.worktreePath)) worktrees.push({ path: t.worktreePath, label: t.worktreeLabel, branch: null, isMain: false });
  }
  const marked = new Set(layout.archivedWorktrees);
  const listed = worktrees.filter((w) => !w.isMain || chats.some((t) => t.worktreePath === w.path));
  // Each one the app made off another marked as made off it, while that one's among them.
  for (const w of listed) {
    const from = layout.branches[w.path];
    if (from && listed.some((t) => t.path === from)) w.from = from;
    const past = layout.pastBranches[w.path];
    if (past?.length) w.past = past;
    const fork = layout.forks[w.path];
    if (fork) w.fork = fork;
  }
  return { git, ...checkoutOf(found), worktrees: listed, archived: (w: Worktree) => away.has(w.path) || (marked.has(w.path) && !taken.has(w.path)) };
}

/** Keep the label separate from the ref: a detached checkout has a folder name but isn't on a branch. */
function checkoutOf({ there, worktrees }: Folder) {
  const own = there ? worktrees.find((w) => w.isMain) : undefined;
  return { branch: own?.label ?? null, checkoutBranch: own?.branch ?? null };
}

let heard: (state: AppState) => void = () => {};
/** `listener`, told each state as it's read: what shows outside the window (the icon's badge, popups) goes by what the page shows. */
export const onStateRead = (listener: (state: AppState) => void): void => void (heard = listener);

let readingThreads: Promise<ThreadInfo[]> | undefined;

/** All projects requests every project's status at once. Share the thread scan only while it's in flight. */
export function statusWorktrees(project: StoredProject): Promise<Worktree[]> {
  readingThreads ??= store.threads().finally(() => { readingThreads = undefined; });
  return shownWorktrees(project, readingThreads);
}

/** A project's worktrees as the sidebar shows them, not archived. */
export async function shownWorktrees(project: StoredProject, reading = store.threads()): Promise<Worktree[]> {
  const [threads, layout] = await Promise.all([reading, store.layout()]);
  const { worktrees, archived } = projectWorktrees(project, threads, layout, project.path ? await folderAt(project.path) : NO_FOLDER);
  return worktrees.filter((w) => !archived(w));
}

/** Void's own worktrees: in a folder it makes worktrees in (`Worktree.own`). */
export async function ownWorktrees(): Promise<(worktreePath: string) => boolean> {
  const roots = (await store.ownWorktreeFolders()).flatMap((folder) => {
    const resolved = path.resolve(folder);
    try {
      return [resolved, realpathSync(resolved)];
    } catch {
      return [resolved];
    }
  });
  return (worktreePath) => roots.some((root) => worktreePath.startsWith(root + path.sep));
}

// What git says of each project, for the board alone: one whose git is stuck is shown as it last was, the others as ever.
const folders = lastKnown(folderAt);
const bases = lastKnown((dir: string) => repoDefaultBranch(dir));
const repos = lastKnown((dir: string) => repoOf(dir));

/** A project's repository as last known, kept between launches too, or by the row it was set up from. */
const lastRepoOf = (projectId: string): string | null =>
  [...projectByRepo].reverse().find(([, id]) => id === projectId)?.[0] ?? teamProjects().find((r) => r.id === projectId)?.repo ?? null;

/** A project's repository: till git's said, as the team's board last had it. */
export async function boardRepo(project: StoredProject): Promise<string | null> {
  if (!project.path) return projectRepo(project);
  const repo = await repos(project.path);
  return repo === undefined ? lastRepoOf(project.id) : repo;
}

/**
 * What git says of a project, and whether it's `said` what's at its folder. Till it has, its chats say whether that's a
 * repository (one's in a worktree), and which worktrees it has (projectWorktrees).
 */
async function gitOf(project: StoredProject, threads: ThreadInfo[]) {
  const { path: dir } = project;
  if (!dir) return { folder: NO_FOLDER, said: true, defaultBranch: null, repo: await boardRepo(project) };
  const [folder, base, repo] = await Promise.all([folders(dir), bases(dir), boardRepo(project)]);
  const git = threads.some((t) => t.projectId === project.id && t.worktreePath !== null && t.worktreePath !== dir);
  const unsaid = { git, worktrees: [{ path: dir, label: path.basename(dir), branch: null, isMain: true }], there: true };
  return { folder: folder ?? unsaid, said: folder !== undefined, defaultBranch: base ?? null, repo };
}

/**
 * A checkout of `repo` where Set up's Clone puts it (the default project location's folder of its name, teamProjects'
 * cloned), if one's there and no other project here has it: Set up's Reconnect (the user's call, Dec 31: "if the folder got
 * disconnected why wouldn't we automatically try the default location to connect it"). Till git's said what it is, none.
 */
async function foundCheckout(project: StoredProject, repo: string | null, stored: StoredProject[]): Promise<string | undefined> {
  const name = repo ? /^github\.com\/[a-z0-9][\w-]*\/([\w.-]+)$/i.exec(repo)?.[1] : undefined;
  if (!name || name === "." || name === "..") return undefined;
  const folder = path.join((await store.projectsFolder()).path, name);
  if (stored.some((p) => p.id !== project.id && p.path !== undefined && path.resolve(p.path) === folder)) return undefined;
  if (!existsSync(folder)) return undefined;
  return (await repos(folder)) === repo ? folder : undefined;
}

/**
 * One needing setup, with its checkout in the default project location if one's there (foundCheckout): connected by itself
 * for a folder that's gone or a team's project not set up here, but not one disconnected on purpose (Disconnect folder:
 * detachedRepo), which waits for its user's choice.
 */
async function withFound(shown: Project, project: StoredProject, stored: StoredProject[]): Promise<Project> {
  if (!shown.needsSetup) return shown;
  const folder = await foundCheckout(project, shown.repo, stored);
  return folder ? { ...shown, found: { folder, auto: project.detachedRepo === undefined || !!project.path } } : shown;
}

/**
 * A project as the page has it, by its name in the team's list (one of it not on this computer, `remote`: its repository's),
 * its worktrees in their saved order (anything new on top) and that order kept in `layout`.
 */
async function shownProject({ project, name, remote, teamScope }: Listed, threads: ThreadInfo[], layout: Layout, own: (worktreePath: string) => boolean): Promise<Project> {
  const { folder, said, defaultBranch, repo } = await gitOf(project, threads);
  const { git, branch, checkoutBranch, worktrees, archived } = projectWorktrees(project, threads, layout, folder);
  for (const w of worktrees) if (!w.isMain && own(w.path)) w.own = true;
  worktrees.sort((a, b) => a.label.localeCompare(b.label));
  const arranged = arrange(worktrees, (w) => w.path, layout.worktrees[project.id]);
  // Till git's said, those with no chat aren't among them, and would lose their places.
  if (said) layout.worktrees[project.id] = arranged.order;
  const { teams, detachedRepo, ...shown } = project;
  // A project created without a folder still supports text-only sessions. A disconnected one needs its folder back.
  const needsSetup = project.id !== NO_PROJECT && branch === null && (remote !== null || detachedRepo !== undefined || !!project.path);
  // Archived ones keep their place in the order, for when they're back.
  const listed = { ...shown, name, path: project.path ?? null, git, defaultBranch, ...(teamScope && { teamScope }), branch, checkoutBranch, repo: remote ?? repo, needsSetup, worktrees: arranged.items.filter((w) => !archived(w)), archived: arranged.items.filter(archived) };
  return remote === null ? listed : { ...listed, remote: true };
}

/** Projects and worktrees in the order the user dragged them into, anything new placed and that order saved; chats oldest first. */
const readState = shareNext((): Promise<AppState> =>
  serialized(async () => {
    const [allProjects, allThreads, layout] = await Promise.all([store.projects(), store.threads(), store.layout()]);
    // Keep local files, but never show old sessions on a team project created after deletion.
    const stored = allProjects.filter((p) => !p.removedAt);
    const shown = new Set(stored.map((p) => p.id));
    const inShown = <T extends { projectId: string }>(items: T[]) => items.filter((item) => shown.has(item.projectId));
    const before = JSON.stringify([layout.projects, layout.worktrees]);
    // The team shown's (main/teamProjects.ts); signed out, every project here.
    const { currentTeam: team, me, shared } = cloudState();
    // A team's scope (its memories, skills and keys) only once this computer shares with it (sharing.ts); till then, this computer's.
    const listed = team ? await listedIn(team, stored, shared?.includes(team) ? me?.id : undefined, boardRepo) : stored.map((project): Listed => ({ project, name: project.name, remote: null }));
    // New projects go under the others, in the order they were added; other teams' keep their places, for when they're shown.
    // Each project here has its place from the first, in the order added, whichever team's shown then (none yet, signed in
    // or not): a team shown later finds its own where they were added, not under the first team's.
    const placed = [...layout.projects, ...stored.map((p) => p.id).filter((id) => !layout.projects.includes(id))];
    const ordered = arrange(listed, (l) => l.project.id, placed, true);
    const known = new Set([...shown, ...teamProjects().map((r) => r.id)]);
    layout.projects = inPlaces(placed.filter((id) => known.has(id)), ordered.order);
    const own = await ownWorktrees();
    // A PR review's chat shows only on its run's page (Background, a bot's Runs); a background agent's, on its card's page (its
    // parent's Background tab), and closed on its own, in Settings' Archived sidebar items (closedAlone); a reviewer agent's from before,
    // nowhere.
    const cutoffs = new Map(listed.map((l) => [l.project.id, l.deletedBefore]));
    const inView = (t: ThreadInfo) => {
      if (t.projectId === null) return true;
      const before = t.teamId === team ? cutoffs.get(t.projectId) : undefined;
      return shown.has(t.projectId) && (before === undefined || t.createdAt > before);
    };
    const threads = allThreads.filter((t) => !isHiddenChat(t) && t.role !== "background" && inView(t)).sort((a, b) => a.createdAt - b.createdAt);
    const projects = await Promise.all(ordered.items.map(async (l) => withFound(await shownProject(l, threads, layout, own), l.project, stored)));
    if (JSON.stringify([layout.projects, layout.worktrees]) !== before) await store.saveLayout(layout);
    const [reviewers, runs, teamRuns, background, localAccount, labels] = await Promise.all([
      repoReviewers.list(), reviewRuns.shown(), teamPrBots.runs(), backgroundWork(store),
      !cloudState().me && threads.some((t) => t.creator) ? currentAccount() : null,
      store.labels(),
    ]);
    const cloud = cloudState();
    const accountId = cloud.me?.id ?? localAccount?.id;
    const state = stateAnswer({
      projects,
      threads,
      // The team shown's alone, as the page has its chats (renderer/queries.ts ofTeam).
      closedBackgroundAgents: closedAlone(allThreads, (t) => inView(t) && (t.teamId ?? null) === team),
      agentTabs: layout.agentTabs,
      replying: replyingThreads(),
      stopping: stoppingThreads(),
      steering: steeringThreads(),
      replyingSince: replyStarts(),
      subagents: runningSubagents(),
      work: withBackground(workOf(), background),
      requests: pendingRequests(),
      cloud,
      ...(accountId && { accountId }),
      remoteTasks: remoteTasks(),
      teammateRequests: teammateRequests(),
      // Another team's, of a project in both, are that team's to show.
      repoReviewers: inShown(reviewers.filter((r) => r.teamId === undefined || r.teamId === team)),
      reviewRuns: inShown([...runs, ...teamRuns].sort((a, b) => a.at - b.at)),
      labels,
    });
    heard(state);
    return state;
  }),
);

/**
 * The app's state, asked for at every change in it. Asked for while it's being read, it's read once more after, for everyone who
 * asked: chats are saved in the same queue, so each save waited for every read before it. Never one without its team: it waits
 * till that's known (boardKnown.ts), outside that queue, as opening the team can itself save projects in it. (A function, as
 * the modules this one loads with take it before `readState` is made.)
 */
export async function loadState(): Promise<AppState> {
  await firstBoard();
  return readState();
}

/** What's done, then the state. */
export async function stated(done: Promise<unknown>): Promise<AppState> {
  await done;
  return loadState();
}

/** What's done to the chat `id`, then the state, as `stated`: failed as the chat was deleted meanwhile, the state alone (there's nothing left to do it to). */
export async function statedIfThere(id: string, done: Promise<unknown>): Promise<AppState> {
  try {
    await done;
  } catch (error) {
    if (await store.info(id)) throw error;
  }
  return loadState();
}

/** Changes the layout, saved one change at a time with every other file of the app's. */
export const editLayout = (change: (layout: Layout) => void): Promise<void> =>
  serialized(async () => {
    const layout = await store.layout();
    change(layout);
    await store.saveLayout(layout);
  });

export const projectOf = async (id: string | null): Promise<StoredProject | undefined> => (await store.projects()).find((p) => p.id === id && !p.removedAt);

/** A project to make a chat in (null: none), its folder still there. */
export async function liveProject(id: string | null): Promise<StoredProject | null> {
  const project = id === null ? null : await projectOf(id);
  if (project === undefined) throw new Error("Project not found.");
  if (project?.path && !existsSync(project.path)) throw new Error(`${project.path} isn’t there any more.`);
  return project;
}

export function stateChanged(): void {
  // A reply that just ended may have opened or merged a pull request.
  forgetPullRequests();
  emit("state:changed");
  // With the window closed (the app stays on, on a Mac), no page asks for it: read for the icon's badge.
  if (!appWindow()) void loadState().catch((err: unknown) => console.error("Couldn't read the state for the badge:", err));
}

/** A chat deleted or archived: its reply and what it had working in the background, stopped. */
export function stopChat(threadId: string): void {
  void interrupt(threadId);
  stopTasksOf(threadId);
}

/** Choose between steering and a new reply inside addSteer's serialized write, as a reply can start between a check here and that write. */
export async function steered(threadId: string, value: string, files: FileUIPart[], { model, ...options }: Pick<Message, "sender" | "app" | "title"> & Pick<Steer, "queue" | "sending"> & { id?: string; model?: string }): Promise<boolean> {
  const steer = steerOf(value, files, options.id);
  // `model`: the one it may reply with, going on by itself after a quit (resumeAfterQuit.ts).
  if (!(await addSteer(threadId, { ...steer, ...options }))) replyTo(threadId, model);
  stateChanged();
  return true;
}

/** Says `text` in the chat as the user (a review's round), and has it replied to. */
export async function say(threadId: string, text: string): Promise<void> {
  if (await steered(threadId, text, [], { app: true }).catch(() => false)) return;
  const sent = await store
    .update(threadId, (thread) => {
      appendSteers(thread);
      const now = Date.now();
      // The app's words, not the user's (Message.app).
      const message = appMessage(text, [], now);
      thread.messages.push(message);
      thread.updatedAt = now;
      return message;
    })
    .catch(() => null);
  if (!sent) return;
  stateChanged();
  replyTo(threadId);
}

/** A name: one line, not empty. */
export function oneLine(value: string): string {
  const name = value.replace(/\s+/g, " ").trim().slice(0, 200);
  if (!name) throw new Error("Name is empty.");
  return name;
}
