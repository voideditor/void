import { dialog } from "electron";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { shareNext } from "../shared/shareNext";
import { NO_PROJECT, type AppState, type FolderSetting, type ProjectDestination, type ProjectSetup } from "../shared/types";
import { track } from "./analytics";
import { clearProjectEnv } from "./ai";
import { findAgentThreads, readAgentThread } from "./chats";
import { ciConfigs } from "./ci";
import { cloudSession, cloudState, projectsChanged } from "./cloud";
import { projectRepo, repoOf } from "./cloudSync";
import { store } from "./data";
import { fileContents, findFiles, listFiles, saveFile } from "./files";
import { failing, git, projectRoot } from "./git";
import { createProjectRepo, pullRequest, repoName, repoPullRequests } from "./github";
import { appWindow, type Handlers } from "./ipc";
import { arrange, inPlaces, serialized, sharePending } from "./layout";
import { archiveFolderOf, deleteFolder, folderDeletion } from "./sessionLife";
import { editLayout, loadState, oneLine, ownWorktrees, projectOf, shownWorktrees, stated, statusWorktrees } from "./state";
import { branchCommits, defaultBranchOf, intoBranches, isCommit, madeOff, originBranches, projectStatus, reviewDiff, startOf, type Start } from "./status";
import type { StoredProject } from "./store";
import { suggestProjects } from "./suggestions";
import { attachFolder, checkoutFor, deleteFromTeam, joinTeam, listedIn, renameInTeam, setUpHere, type ProjectLocation } from "./teamProjects";

/** `dir`, or a folder the user picks; null if they cancel. */
async function folderFor(dir?: string, purpose?: "folder" | "clone-to"): Promise<string | null> {
  if (dir) return dir;
  const win = appWindow();
  const options = {
    properties: ["openDirectory" as const],
    ...(purpose === "folder" && { title: "Choose the existing project folder", message: "Choose the existing project folder.", buttonLabel: "Use folder" }),
    ...(purpose === "clone-to" && { title: "Choose where to clone the project", message: "Void will clone the project into a new folder here.", buttonLabel: "Clone here" }),
  };
  const choice = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
  return choice.canceled ? null : (choice.filePaths[0] ?? null);
}

/** A dropped path, unlike a native folder pick, can point to a file or a folder that no longer exists. */
async function projectFolder(dir?: string, purpose?: "folder" | "clone-to"): Promise<string | null> {
  if (!dir) return folderFor(undefined, purpose);
  const directory = path.isAbsolute(dir) && await stat(dir).then((info) => info.isDirectory(), () => false);
  if (!directory) throw new Error("Choose an existing folder.");
  return dir;
}

/** The default location needs no prompt. A cancelled picker must never fall back to cloning in the default location. */
async function setupLocation(how: ProjectSetup, dir?: string): Promise<ProjectLocation | null> {
  if (how === "clone") return { cloneIn: undefined };
  const picked = await projectFolder(dir, how);
  if (!picked) return null;
  return how === "folder" ? { folder: picked } : { cloneIn: picked };
}

/** Where new worktrees or projects go: a folder the user picks, or (null) the default one again. */
async function chooseFolder(dir: string | null | undefined, current: () => Promise<FolderSetting>, save: (folder: string | null) => Promise<FolderSetting>): Promise<FolderSetting> {
  if (dir === null) return save(null);
  const folder = await projectFolder(dir);
  return folder ? save(folder) : current();
}


const changeProject = (id: string, change: (project: StoredProject) => void | Promise<void>): Promise<AppState> =>
  stated(
    serialized(async () => {
      const projects = await store.projects();
      const project = projects.find((p) => p.id === id && !p.removedAt);
      if (!project) throw new Error("Project not found.");
      await change(project);
      await store.saveProjects(projects);
    }),
  );

/**
 * An error once git's limit is up, if it's stuck in the repository: asked before joining the queue every chat's saved in
 * (serialized), where they'd all wait with it. Asked each time, and git looks at every worktree's folder: worktreesOf may
 * answer from memory. Calls made while it's asked go on in the order they came (archived, then brought back).
 */
const gitAnswers = sharePending((repo: string) => git(repo, "worktree", "list").then(() => null, failing(null)));

/**
 * A worktree archived, or back, by its path (sessionLife.ts archiveFolderOf: the sessions working in it with it, each whole):
 * never the repository's own checkout, and only one the app made (another app's is that app's to put away).
 */
async function archive(projectId: string, worktreePath: string, archived: boolean): Promise<void> {
  const project = (await store.projects()).find((p) => p.id === projectId);
  if (!project) throw new Error("No such worktree.");
  const repo = project.path;
  if (repo && path.resolve(worktreePath) === path.resolve(repo)) throw new Error("The default working tree stays.");
  if (archived && !(await ownWorktrees())(worktreePath)) throw new Error("Only worktrees Void made can be archived.");
  await archiveFolderOf(project, worktreePath, archived);
}

/** Where a worktree's work starts (status.ts startOf), as its project has it. */
async function startAt(worktreePath: string): Promise<Start | null> {
  for (const project of await store.projects()) {
    if (!project.path || project.removedAt) continue;
    const worktrees = await shownWorktrees(project);
    const worktree = worktrees.find((w) => w.path === worktreePath);
    if (!worktree) continue;
    return startOf(worktreePath, { fork: worktree.fork, off: madeOff(worktree, worktrees, await defaultBranchOf(project.path)), branch: worktree.branch });
  }
  return null;
}

/**
 * No project: a project as any other, its own local repository in the app's folder (its tasks' worktrees, agents, files and
 * terminal as any project's, and any PR reviewers made for it), made the first time the app runs without it on file; chats
 * saved in none are its (store.ts).
 */
export async function ensureNoProject(): Promise<void> {
  if ((await store.projects()).some((p) => p.id === NO_PROJECT)) return;
  const folder = path.join(store.dir, "no-project");
  // Its repository, made where it can be; else a project with no folder, its chats still its.
  const made =
    existsSync(folder) ||
    (await createProjectRepo("No project", folder, false).then(
      () => true,
      (err: unknown) => {
        console.error("couldn't make No project's folder:", err);
        return false;
      },
    ));
  await serialized(async () => store.saveProjects([...(await store.projects()), { id: NO_PROJECT, name: "No project", ...(made && { path: folder }) }]));
}

/** Where a task sent with no project picked goes: No project, made if it isn't on file, back if it was removed (as any project added again). */
export async function noProject(): Promise<string> {
  await ensureNoProject();
  await serialized(async () => {
    const projects = await store.projects();
    const project = projects.find((p) => p.id === NO_PROJECT);
    if (!project?.removedAt) return;
    delete project.removedAt;
    await store.saveProjects(projects);
  });
  return NO_PROJECT;
}

/**
 * Git's state of each of a project's worktrees, by path. The page asks at every agent's tool result, and so do the board, the
 * chat tools and sharing: each reading it for itself, they piled up faster than git answered, and a chat's list_chats waited
 * minutes. Asked for while it's being read, it's read once more after, for all of them.
 */
const readStatus = shareNext(async (projectId: string, focus: string[] | null) => {
  const project = await projectOf(projectId);
  return project?.path ? projectStatus(project, await statusWorktrees(project), focus ?? undefined) : {};
});
export const projectWorktreeStatus = (projectId: string, focus?: string[]) => readStatus(projectId, Array.isArray(focus) ? focus.filter((w) => typeof w === "string") : null);

const projectPath = async (projectId: string | null) => (await projectOf(projectId))?.path;
const shownTeam = () => cloudState().currentTeam;

/** Keep a folder selection tied to the account and team that opened the picker. */
function projectDestination(confirmed?: ProjectDestination) {
  const { currentTeam, me } = cloudState();
  if (confirmed && (confirmed.teamId !== currentTeam || confirmed.userId !== (me?.id ?? null))) throw new Error("The account or team changed. Try again.");
  return { currentTeam, me };
}

/** Put in the team shown (added, made or set up while it shows), its list in the cloud too: not reached, it's put on it later. */
async function joinShown(projectId: string, team = shownTeam(), session = cloudSession()): Promise<void> {
  await joinTeam(session, team, projectId).catch((err: unknown) => console.error("couldn't put a project on its team's list:", err));
  await projectsChanged();
}

/** Reconnect in place. A project's local id can differ from every team's id for the same repository. */
async function connectFolder(project: StoredProject, location: ProjectLocation): Promise<{ state: AppState; error?: string }> {
  const root = await checkoutFor(await projectRepo(project), location);
  if (typeof root !== "string") return { state: await loadState(), error: root.error };
  const other = (await store.projects()).find((p) => p.path === root && p.id !== project.id && !p.removedAt);
  if (other) return { state: await loadState(), error: `That folder is already ${other.name}’s.` };
  const state = await changeProject(project.id, (current) => {
    if (current.path !== project.path || current.detachedRepo !== project.detachedRepo) throw new Error("The project folder changed. Try again.");
    attachFolder(current, root);
  });
  await projectsChanged();
  return { state };
}

/**
 * A folder's project (its repository's own checkout's, or the plain folder's): the one there, back if it was removed (its settings
 * and chats kept), else one made; put in the team shown, as it was when this began (`confirmed`, as the page saw it).
 */
export async function projectFor(folder: string, how: "existing_folder" | "imported", confirmed?: ProjectDestination): Promise<string> {
  const root = await projectRoot(folder);
  const repo = await repoOf(root, true);
  // Check after the folder lookup and keep the same team through the asynchronous save.
  const { currentTeam } = projectDestination(confirmed);
  const session = cloudSession();
  const id = await serialized(async () => {
    const projects = await store.projects();
    let project = projects.find((p) => p.path === root) ?? (repo ? projects.find((p) => p.detachedRepo === repo) : undefined);
    if (project?.path && !project.removedAt) return project.id;
    // Reopening a disconnected repository through Add project also keeps its settings and chats.
    if (project) {
      delete project.removedAt;
      attachFolder(project, root);
    } else projects.push((project = { id: randomUUID(), name: path.basename(root), path: root }));
    await store.saveProjects(projects);
    track("project_added", { how });
    return project.id;
  });
  await joinShown(id, currentTeam, session);
  return id;
}

/** Folders of projects shown (the team shown's; signed out, all): another team's is suggested, to add to this one too. */
async function shownFolders(): Promise<string[]> {
  const stored = (await store.projects()).filter((p) => !p.removedAt);
  const team = shownTeam();
  const shown = team ? (await listedIn(team, stored)).map((l) => l.project) : stored;
  return shown.flatMap((p) => (p.path ? [p.path] : []));
}

export const projectHandlers = {
  getState: () => loadState(),
  teamProjects: async (team) => {
    const { me, teams, shared } = cloudState();
    if (!me || !teams.some((t) => t.id === team)) throw new Error("You’re not in that team.");
    const [all, layout] = await Promise.all([store.projects(), store.layout()]);
    // Its scope only once this computer shares with the team (sharing.ts), as the sidebar's (state.ts).
    const listed = await listedIn(team, all.filter((p) => !p.removedAt), shared?.includes(team) ? me.id : undefined);
    const links = await Promise.all(listed.map(async ({ project, name, remote, teamScope }) => {
      if (project.id === NO_PROJECT) return { id: project.id, name, repo: null };
      return { id: project.id, name, repo: remote ?? await projectRepo(project), ...(teamScope && { teamScope }) };
    }));
    const current = cloudState();
    if (me.id !== current.me?.id || !current.teams.some((t) => t.id === team)) throw new Error("The account or team changed. Try again.");
    return arrange(links, (link) => link.id, layout.projects, true).items;
  },
  readChat: (threadId) => store.messagesOf(threadId),
  suggestProjects: async () => suggestProjects(await shownFolders()),
  pickFolder: (purpose) => folderFor(undefined, purpose),
  addProject: async (dir, confirmed) => {
    const folder = await folderFor(dir);
    if (!folder) return { state: await loadState(), projectId: null };
    const projectId = await projectFor(folder, "existing_folder", confirmed);
    return { state: await loadState(), projectId };
  },
  // A folder of its name where new projects go, with a first commit; unless it's local, a private repository on GitHub.
  createProject: async (value, how) => {
    const name = oneLine(value);
    const folder = path.join((await store.projectsFolder()).path, repoName(name));
    const { pushError } = await createProjectRepo(name, folder, how !== "local");
    const project: StoredProject = { id: randomUUID(), name, path: folder };
    await serialized(async () => store.saveProjects([...(await store.projects()), project]));
    await joinShown(project.id);
    track("project_added", { how: "new_project" });
    const error = pushError === null ? {} : { error: `It’s made, and on GitHub, but pushing its first commit there didn’t work: ${pushError}` };
    return { state: await loadState(), projectId: project.id, ...error };
  },
  // On the team's list, renamed there, for everyone in it; and here (signed out, its name), unless it isn't on this computer.
  renameProject: async (projectId, value) => {
    const name = oneLine(value);
    const team = shownTeam();
    const listed = team !== null && (await renameInTeam(cloudSession(), team, projectId, name));
    if (listed && !(await projectOf(projectId))) return loadState();
    return changeProject(projectId, (project) => void (project.name = name));
  },
  intoBranches: async (projectId) => {
    const repo = await projectPath(projectId);
    return repo ? intoBranches(repo) : { branches: [], repoDefault: null };
  },
  originBranches: async (projectId) => {
    const repo = await projectPath(projectId);
    return repo ? originBranches(repo) : [];
  },
  setUpProject: async (projectId, how, dir, confirmed) => {
    const { currentTeam: team, me } = projectDestination(confirmed);
    const location = await setupLocation(how, dir);
    if (!location) return { state: await loadState(), projectId: null };
    const local = await projectOf(projectId);
    if (shownTeam() !== team || cloudState().me?.id !== me?.id) throw new Error("The account or team changed. Try again.");
    if (local) {
      if (local.path && existsSync(local.path)) throw new Error("This project already has a folder.");
      const result = await connectFolder(local, location);
      return { ...result, projectId: result.error ? null : projectId };
    }
    if (!team) throw new Error("Project not found.");
    const done = await setUpHere(cloudSession(), team, projectId, location);
    if ("error" in done) return { state: await loadState(), projectId: null, error: done.error };
    track("project_added", { how: "team_set_up" });
    await projectsChanged();
    return { state: await loadState(), projectId: done.projectId };
  },
  setProjectFolder: async (projectId, dir) => {
    if (dir === null) {
      // Before the queue, as gitAnswers: its repository's known from then on (repoOf).
      const connected = await projectOf(projectId);
      if (connected) await projectRepo(connected);
      const state = await changeProject(projectId, async (project) => {
        if (project.path) project.detachedRepo = await projectRepo(project);
        delete project.path;
      });
      return { state };
    }
    const folder = await projectFolder(dir);
    if (!folder) return { state: await loadState() };
    const project = await projectOf(projectId);
    if (!project) throw new Error("Project not found.");
    return connectFolder(project, { folder });
  },
  // Delete only the project and team the user confirmed. No project hides itself when empty.
  removeProject: async (projectId, team, scope) => {
    if (projectId === NO_PROJECT) throw new Error("No project can’t be deleted.");
    if (team !== shownTeam() || (scope && scope.teamId !== team)) throw new Error("The team changed. Try again.");
    if (!team) {
      const state = await changeProject(projectId, (project) => void (project.removedAt = Date.now()));
      await clearProjectEnv(projectId);
      return state;
    }
    const last = await deleteFromTeam(cloudSession, team, projectId, scope);
    if (last) await clearProjectEnv(projectId);
    await projectsChanged();
    return loadState();
  },
  getProjectsFolder: () => store.projectsFolder(),
  setProjectsFolder: (dir) => chooseFolder(dir, store.projectsFolder, store.saveProjectsFolder),
  getWorktreesFolder: () => store.worktreesFolder(),
  setWorktreesFolder: (dir) => chooseFolder(dir, store.worktreesFolder, store.saveWorktreesFolder),
  getWorktreeMode: () => store.worktreeMode(),
  setWorktreeMode: (mode) => store.saveWorktreeMode(mode),

  // Its branch by name, then its chats and the other folders deleted with them.
  worktreeDeletion: (projectId, worktreePath) => folderDeletion(projectId, worktreePath),
  deleteWorktree: async (projectId, where) => {
    const deleted = await deleteFolder(projectId, where);
    return { state: await loadState(), deleted };
  },
  archiveWorktree: async (projectId, worktreePath, archived) => {
    const project = await projectOf(projectId);
    if (project?.path) await gitAnswers(project.path);
    return stated(archive(projectId, worktreePath, archived));
  },
  reorder: (kind, parent, ids) =>
    stated(
      editLayout((layout) => {
        // The team shown's, in their places: other teams' keep theirs.
        if (kind === "project") layout.projects = inPlaces(layout.projects, ids);
        else if (parent) layout.worktrees[parent] = ids;
        else throw new Error("Invalid list.");
      }),
    ),
  setAgentTab: (agent, id, open) => {
    if (!/^[\w.:-]+$/.test(id)) throw new Error("No such chat.");
    return stated(editLayout((layout) => void (layout.agentTabs[`${agent}:${id}`] = open)));
  },

  getStatus: projectWorktreeStatus,
  getAgentThreads: async (projectId) => {
    const project = await projectOf(projectId);
    return project?.path ? findAgentThreads((await shownWorktrees(project)).map((w) => w.path)) : [];
  },
  readAgentThread,
  getDiff: async (worktreePath, scope = "uncommitted") => {
    if (!(scope === "all" || scope === "uncommitted" || isCommit(scope))) throw new Error("No such changes.");
    return reviewDiff(worktreePath, scope, scope === "all" ? await startAt(worktreePath) : null);
  },
  branchCommits: async (worktreePath) => branchCommits(worktreePath, await startAt(worktreePath)),
  ciConfigs,
  findFiles: (worktreePath, paths) => findFiles(worktreePath, paths.filter((p) => p.length > 0 && p.length < 1024)),
  fileContents,
  listFiles,
  saveFile,
  listPullRequests: async (projectId) => {
    const folder = await projectPath(projectId);
    return folder ? repoPullRequests(folder) : [];
  },
  getPullRequest: async (ref, projectId) => pullRequest(ref, (await projectPath(projectId)) ?? null),
} satisfies Partial<Handlers>;
