import type { FileUIPart } from "ai";
import { useEffect, useState } from "react";
import { isSideChat, type AgentThread, type AppCommand, type BrowserState, type Project, type ProjectSetup, type RepoReviewer, type TeamProjectLink, type ThreadInfo } from "../shared/types";
import { api, on, platform } from "./api";
import { attachmentKey } from "./attachmentFiles";
import { useBackKeys } from "./backKeys";
import { showSaved } from "./chat";
import { openChatRequest } from "./ChatRequests";
import { archivedActions, inviteActions, projectDeleteActions } from "./archivedActions";
import { makeTask } from "./boxTasks";
import { draftKey, draftOf, setDraft } from "./composerDrafts";
import { WHY } from "./ConnectGitHub";
import { dictationShortcut } from "./Dictation";
import { whenSettingsRead } from "./SettingsModal";
import { closeFileTab } from "./fileDrafts";
import { findCommand } from "./find/state";
import { startDeleting, whenMade } from "./making";
import type { NewTask } from "./NewChat";
import { addFolder, created, makeProject } from "./projectMaking";
import type { NewProjectAsk } from "./newProject";
import { aiSettingsKey, chatOriginQuery, editThread, openWhenRead, putState, queryClient, refreshWorktree, renameProject, restoreWorktree, setProjectFolder, setUpProject, settingsProject, stateKey, statusQuery, unarchive, updateState, useStableCallbacks } from "./queries";
import { botPage, boxAt, boxOf, showing, tabNames, type Box, type Shell, type View } from "./shell";
import { focusSideChat, newSideChat } from "./SideChats";
import { chooseBrowser, closedSide, closeFile, closeSide, openBrowser, openFile, openSide, showKey, tabsOf, withPanes, type Panes, type SideTab } from "./sideTabs";
import { boardTarget, type Target } from "./target";
import { report, showError } from "./ui/ErrorPopups";
import { userAt } from "./userAt";

declare global {
  interface WindowEventMap {
    /** A link clicked in an agent's visual (Widget): beside the chat, or (`outside`) in the system's browser. */
    "void:open-link": CustomEvent<{ url: string; outside: boolean }>;
    /** A chat a reply links (Markdown's ChatLink). */
    "void:open-chat": CustomEvent<string | { taskId: string; chatId: string }>;
  }
}

const PR_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/;

/** A page's address as browsers tell pages apart: the same page written two ways is one (a bare host gets its /). */
const address = (url: string) => URL.parse(url)?.href ?? url;

const reopened = ({ archivedAt: _, ...chat }: ThreadInfo): ThreadInfo => chat;

async function agentChatFile(agentThread: AgentThread): Promise<FileUIPart> {
  const [messages, { chatFile }] = await Promise.all([api.readAgentThread(agentThread.agent, agentThread.id), import("./chatFile")]);
  return chatFile(agentThread, messages);
}

/** A file attached to a box's draft (composerDrafts.ts), unless one of its name is already. */
const withFile = (file: FileUIPart) => (files: FileUIPart[]) => (files.some((f) => f.filename === file.filename) ? files : [...files, file]);

/** A box whose files change: shown in `shown`, its draft's `key` the team's shown then. */
export type FilesAt = { shown: View; target: Target; key: string };

function boxActions(s: Shell) {
  const filesHere = (): FilesAt | null => {
    const shown = s.viewNow.current;
    const box = boxOf(s.state, shown);
    return box && { shown, target: box.target, key: draftKey(box.target) };
  };
  /**
   * The files of a box's draft changed: the box shown, or `at`, the one shown as a change began that ends later (a screenshot,
   * a chat's transcript read: another team's board may be shown by then, and they're not its). On All projects, that fixes
   * its project: it's the one they're for, whatever's written to next.
   */
  const changeFiles = (change: (files: FileUIPart[]) => FileUIPart[], at = filesHere()) => {
    if (!at) return;
    setDraft(at.key, { files: change(draftOf(at.key).files) });
    const shown = s.viewNow.current;
    if (shown === at.shown && shown.kind === "all" && !shown.pick) s.setView({ ...shown, pick: at.target });
  };
  return {
    changeFiles,
    attachAgentChat: (agentThread: AgentThread) => {
      const at = filesHere();
      void agentChatFile(agentThread).then((file) => changeFiles(withFile(file), at), report);
    },
    /** Only a worktree choice leaves All projects open, even if the selected project was already the default. */
    moveBox: (target: Target, via: "project" | "worktree") => {
      const { view, box } = s;
      if (!box) return;
      if (view.kind === "all" && via === "worktree") return s.setView({ ...view, pick: target });
      if (view.kind === "new") s.markBox(view.target, false);
      s.markBox(target, true);
      s.setView(boxAt(target));
    },
    makeTask: (box: Box, sent: { text: string; files: FileUIPart[]; task: NewTask; stay?: boolean }) => makeTask(s, box, sent),
  };
}

/** A repeat while reading the question, confirming or deleting must not open a second prompt.
 * Key a tab by its chat throughout: the same tab can acquire a worktree in the meantime. */
const removing = new Set<string>();
function removeOnce(key: string, run: () => Promise<void>) {
  if (removing.has(key)) return;
  removing.add(key);
  void run().catch(report).finally(() => removing.delete(key));
}

/** Delete a task and its branches, or one agent's branch (`name`), after confirming what goes with it (unless `asked` already). */
async function removeWorktree(s: Shell, projectId: string, path: string, { name, asked = false }: { name?: string; asked?: boolean } = {}) {
  const { label, detail } = await api.worktreeDeletion(projectId, path);
  const title = s.state.threads.filter((t) => t.worktreePath === path && !isSideChat(t)).sort((a, b) => a.createdAt - b.createdAt)[0]?.title;
  if (!asked && !(await s.confirm({ title: `Delete ${name ?? `“${title ?? label}”`}?`, description: detail, action: "Delete", danger: true }))) return;
  const branches = s.state.projects.find((p) => p.id === projectId)?.worktrees.filter((w) => w.task === path).map((w) => w.path) ?? [];
  if (!name) s.setView((current) => showing(s.state, current, projectId, path) ? boxAt(boardTarget(s.state.projects, projectId, path)) : current);
  else if (s.thread?.worktreePath === path && s.taskRoot) s.openThread(s.taskRoot.id);
  const done = startDeleting({ paths: [path, ...branches] });
  try {
    const { state } = await api.deleteWorktree(projectId, path);
    putState(state);
  } catch (err) {
    void queryClient.invalidateQueries({ queryKey: stateKey });
    showError(`Couldn’t delete “${label}”`, err);
  } finally {
    done();
    void queryClient.invalidateQueries({ queryKey: ["status", projectId] });
  }
}

function projectActions(s: Shell) {
  return {
    openKanban: (projectId: string | null) => s.startNew(boardTarget(s.state.projects, projectId)),
    /**
     * New project's choice (the sidebar's menu's, the task box's project picker's): its name asked for in the sidebar's list,
     * or a folder added; its page shows as soon as it's to be made. Asked from a box (`from`), what's in it goes with it.
     */
    askNewProject: (what: NewProjectAsk, from?: Box) => {
      if ("name" in what) return s.setNaming({ kind: what.name, from });
      void addFolder(s, what.add, from).catch(report);
    },
    /** The new project's name, typed in the sidebar's list (null, none); one on GitHub, made once GitHub's connected. */
    nameProject: (name: string | null) => {
      const asked = s.naming;
      s.setNaming(null);
      if (!name || !asked) return;
      const make = () => makeProject(s, name, created(name, asked.kind), asked.from);
      if (asked.kind === "local") return make();
      void s.connectGitHub(WHY.newRepo(name)).then((connected) => connected && make());
    },
    deleteProject: (teamId: string | null, link: TeamProjectLink) =>
      void (async () => {
        const team = s.state.cloud.teams.find((t) => t.id === link.teamScope?.teamId);
        if (link.teamScope && !team) throw new Error("The team changed. Try again.");
        const description = team
          ? `This permanently deletes the project from ${team.name} for everyone on the team. Local files stay on disk.`
          : "This permanently deletes the project from Void. Local files stay on disk.";
        if (!(await s.confirm({ title: `Delete “${link.name}”?`, description, action: "Delete project", danger: true }))) return;
        const project = await settingsProject(s.state.cloud, teamId, link);
        if (project.name !== link.name) throw new Error("The project changed. Try again.");
        await updateState(() => api.removeProject(project.id, teamId, project.teamScope));
        s.setView((current) => (showing(s.state, current, project.id) ? null : current));
        void queryClient.invalidateQueries({ queryKey: ["team-projects"] });
        void queryClient.invalidateQueries({ queryKey: ["env-vars", project.id] });
        void queryClient.invalidateQueries({ queryKey: ["saved-keys"] });
      })().catch(report),
    /** Keep the same board except when setup finds an existing checkout with a different local id. */
    setUpProject: async (projectId: string, how: ProjectSetup, onStart: () => void) => {
      const { currentTeam: teamId, me } = s.state.cloud;
      const folder = how === "clone" ? undefined : await api.pickFolder(how);
      if (folder === null) return;
      onStart();
      const here = await setUpProject(projectId, how, folder, { teamId, userId: me?.id ?? null });
      if (here && here !== projectId && s.board?.kind === "project") s.startNew(boardTarget(s.state.projects, here));
    },
    openPendingProject: (key: string) => s.setView({ kind: "making-project", key }),
    openAll: () => s.setView({ kind: "all" }),
    openRemote: s.openRemote,
    /** A bot's row, clicked: its page (docs/design.md, A bot). */
    openBot: (bot: RepoReviewer) => s.setView(botPage(bot)),
    /** A bot deleted from its row's ⋯ on the board, asked first, as a task is. */
    removeBot: (bot: RepoReviewer) =>
      void (async () => {
        if (!(await s.confirm({ title: `Delete “${bot.name}”?`, description: "This will delete the bot and its instructions. It can't be undone.", action: "Delete", danger: true }))) return;
        await updateState(() => api.deleteRepoReviewer(bot.id), (st) => ({ ...st, repoReviewers: st.repoReviewers.filter((r) => r.id !== bot.id) }));
      })().catch(report),
    /** A bot renamed in its row on the board (renameBot, as its title on its page is). */
    renameBot,
    /** A new bot in a project (its board's Bots' +): its onboarding, over the board (docs/design.md, A bot). */
    newBot: (projectId: string) => s.setNewBotFor(projectId),
    openProjectSettings: (teamId: string | null, link: TeamProjectLink) =>
      void settingsProject(s.state.cloud, teamId, link).then((project) => s.setProjectSettingsFor(project.id), report),
    showProjectInSettings: (projectId: string) => s.settingsAt({ to: "team-project", projectId }),
    openSettings: () => whenSettingsRead(() => s.setSettingsOpen(true)),
    // Add provider (the model menu's, the input box's): Settings › Providers, its Add a provider lit (with none connected, its
    // list's search).
    openApiKeys: () => s.settingsAt({ to: "add-provider" }),
    ...inviteActions(s),
    openChatRequests: () => void openChatRequest(s).catch(report),
    reviewRequest: (id: string) => void openChatRequest(s, id).catch(report),
    /** Invite people…'s New team: Settings › Team, its New team lit. */
    openNewTeam: () => s.settingsAt({ to: "new-team" }),
    openBilling: () => s.settingsAt({ to: "team-billing" }),
    newTask: s.newTask,
    newTaskIn: s.newTaskIn,
    // Settings' (its Closed chats, Worktrees and Projects).
    renameProject, setProjectFolder, restoreWorktree, unarchive,
  };
}

/**
 * A task's Main agent's × (its own chat's tab), asked first as a tab's × is: with agents, its red button a menu of them,
 * opening as it's pointed at, the one picked taking over (its conversation the Main agent's, its own chat and tab gone);
 * with none, Start new, a new Main agent there. Either way the old one's chat goes; the task stays as it was.
 */
function closeManager(s: Shell) {
  void (async () => {
    const root = s.taskRoot;
    if (!root) return;
    const names = tabNames(s.agentChats ?? []);
    const agents = s.agentChats ?? [];
    let picked: string | null;
    if (agents.length > 0) {
      const choices = agents.map((a) => ({ value: a.chat.id, label: names.get(a.chat.id) ?? a.chat.title }));
      picked = await s.choose({ title: "Close Main agent?", description: "Deletes its chat. The agent you pick takes over.", action: "Replace", danger: true, choices });
    } else {
      picked = (await s.confirm({ title: "Close Main agent?", description: "Deletes the chat and starts a new one. Can't be undone.", action: "Start new", danger: true })) ? "" : null;
    }
    if (picked === null) return;
    await updateState(() => api.replaceManager(root.id, picked || null), (st) => ({ ...st, threads: st.threads.filter((t) => t.id !== picked) }));
    // Its conversation as now saved: the one picked's, or none.
    void showSaved(root.id);
  })().catch(report);
}

/** When a task's agent disappears, return to its Main tab without waiting for the branch to be deleted. */
function leaveDeleted(s: Shell, id: string, chat?: ThreadInfo) {
  if (s.thread?.id === id && s.taskRoot && s.taskRoot.id !== id && (chat?.making || chat?.taskId)) s.openThread(s.taskRoot.id);
  else s.leaveChat(id);
}

/** Confirm against the chat we clicked, even if its branch arrives while the question is open. */
async function removeChat(s: Shell, id: string, name?: string, asked = false) {
  const chat = s.state.threads.find((t) => t.id === id);
  const gone = chat ?? s.state.closedBackgroundAgents.find((t) => t.id === id);
  if (!gone) return;
  const description = chat?.making && chat.role === "agent" && chat.worktreePath ? "Deletes its chat and unused branch. Can’t be undone." : "Deletes the chat. Can’t be undone.";
  if (!asked && !(await s.confirm({ title: `Delete ${name ?? `“${gone.title}”`}?`, description, action: "Delete", danger: true }))) return;
  leaveDeleted(s, id, chat);
  const done = startDeleting({ chat: id });
  try {
    // Creation publishes its own snapshot. Keep the ID hidden through that write, then delete the saved
    // chat (main checks whether its branch is unused). Failed creation already reported its error.
    if (await whenMade(id)) putState(await api.deleteThread(id));
  } catch (err) {
    void queryClient.invalidateQueries({ queryKey: stateKey });
    throw err;
  } finally {
    done();
  }
}

function taskActions(s: Shell) {
  return {
    archiveWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const worktree = s.state.projects.find((p) => p.id === projectId)?.worktrees.find((w) => w.path === worktreePath);
        if (!worktree) return;
        // With uncommitted changes, ask first (they stay in its folder either way), as the window has them: reading them
        // again here would leave its row a frame after its menu's gone.
        const status = queryClient.getQueryData(statusQuery(projectId).queryKey)?.[worktreePath];
        const description = `This will archive the chat, but the +${status?.added} -${status?.removed} changes will stay in the folder.`;
        if (status && status.added + status.removed > 0 && !(await s.confirm({ title: `Archive “${worktree.label}”?`, description, action: "Archive" }))) return;
        if (showing(s.state, s.view, projectId, worktreePath)) s.startNew(boardTarget(s.state.projects, projectId, worktreePath));
        const archive = (p: Project) => ({ ...p, worktrees: p.worktrees.filter((w) => w.path !== worktreePath), archived: [...p.archived, worktree] });
        await updateState(() => api.archiveWorktree(projectId, worktreePath, true), (st) => ({ ...st, projects: st.projects.map((p) => (p.id === projectId ? archive(p) : p)) }));
      })().catch(report),
    deleteWorktree: (projectId: string, path: string, asked = false) => removeOnce(path, () => removeWorktree(s, projectId, path, { asked })),
    removeAgent: (id: string, projectId: string, branch: string, name: string) => removeOnce(id, () => removeWorktree(s, projectId, branch, { name })),
    /** A chat opened; `alongside`, what else opening it changes, then too. */
    openChat: (threadId: string, alongside?: () => void) => {
      const chat = s.state.threads.find((t) => t.id === threadId);
      if (!chat) return;
      s.openThread(threadId, () => {
        if (chat.archivedAt) editThread(chat.id, () => api.archiveThread(chat.id, false), reopened);
        alongside?.();
      });
    },
    remove: (id: string, name?: string, asked = false) => removeOnce(id, () => removeChat(s, id, name, asked)),
  };
}

function besideActions(s: Shell, linkTabs: Map<string, { id: string | null }>) {
  return {
    /** A command from a reply, run in the terminal beside the chat: from a chat's (`chat`), what it printed goes to that chat as it ends. */
    runCommand: (command: string, chat?: string) => {
      if (!s.cwd) return;
      s.openBeside((p) => openSide(p, "terminal"));
      void api.terminalRun(s.cwd, command, chat).catch((err: unknown) => showError("Couldn’t run the command", err));
    },
    /** A file a reply linked: its tab beside the chat, at the line, for the task shown now, wherever the user is once it's read. */
    openFile: (file: string, line: number | null) => {
      const key = s.sideKey;
      openWhenRead(queryClient, file, () => s.openBeside((p) => openFile(p, file, line), key), s.cwd);
    },
    /** A pull request in a PR tab beside the chat shown, any other page in a browser tab of its own; either way in front. */
    openUrl: (url: string) => {
      if (PR_URL.test(url)) return s.openLinked((p) => openSide(p, "pr", url));
      const owner = s.sideKey;
      const link = `${owner}\n${address(url)}`;
      const made = linkTabs.get(link);
      // Open already beside this chat (the tab this link opened, or another on its page): that tab to the front. Still being
      // made (a double click's second): it shows once it's made.
      const tabs = tabsOf((s.sides[owner] ?? closedSide).panes).flatMap((t) => (t.kind === "browser" ? [t] : []));
      const open = tabs.find((t) => t.id === made?.id) ?? tabs.find((t) => address(queryClient.getQueryData<BrowserState>(["browser", t.id])?.url ?? "") === address(url));
      if (made?.id === null) return;
      if (open) return s.openLinked((p) => showKey(p, open.key), owner);
      const tab: { id: string | null } = { id: null };
      linkTabs.set(link, tab);
      void api.browserOpen(s.shownKey).then(
        (id) => {
          tab.id = id;
          void api.browserNavigate(id, url).catch(() => {});
          // Reveal the column and select the new tab together, never flashing the previous tab first.
          s.openBeside((p) => openBrowser(p, id), owner);
        },
        (err: unknown) => {
          linkTabs.delete(link);
          report(err);
        },
      );
    },
    openAttachment: (file: FileUIPart) => s.openBeside((p) => openFile(p, attachmentKey(file), null)),
    /** A tab opened beside a chat, in its own column (a side chat's, its chat's): by the user, or a link they clicked; or by its agent, wherever the user is, who stays there. */
    openBesideChat: (threadId: string, change: (panes: Panes) => Panes, by: "user" | "link" | "agent" = "user") => {
      const key = s.state.threads.find((t) => t.id === threadId)?.sideOf ?? threadId;
      if (by === "agent") s.updatePanes(change, key, true);
      else if (by === "link") s.openLinked(change, key);
      else s.openBeside(change, key);
    },
    /** Another agent's chat, continued: its board's box shown, the chat attached to its draft. */
    continueChat: (file: FileUIPart) => {
      if (s.view.kind !== "agent" || !s.at) return;
      const key = draftKey(s.at);
      setDraft(key, { files: withFile(file)(draftOf(key).files) });
      s.startNew(s.at);
    },
    command: (command: AppCommand, inBrowser: boolean) => commandsOf(s)[command](inBrowser),
  };
}

/**
 * The column's tab in front where the user is (userAt.ts; docs/design.md, The side column): split, the one shown in their half
 * (a browser tab's page having the focus, the half showing a page); else, or with them elsewhere, the top half's.
 */
function frontTab(s: Shell, inBrowser: boolean): SideTab | undefined {
  const { low } = s.panes;
  const shownIn = (half: { side: SideTab[]; shown: string | null }) => half.side.find((t) => t.key === half.shown);
  const below = low && (inBrowser ? shownIn(low)?.kind === "browser" && shownIn(s.panes)?.kind !== "browser" : userAt() === "low");
  return shownIn(below ? low : s.panes);
}

/** The tab beside the chat ⌘W and ⌘\ close: the one in front where the user is, if that's in the column (or a browser tab's page). */
const tabToClose = (s: Shell, inBrowser: boolean) => ((inBrowser || userAt()) && s.sideShown ? frontTab(s, inBrowser) : undefined);

/** Settings or a dialog is over the page (each put straight in <body>): nothing under it closes. */
const covered = () => !!document.querySelector('body > :is([role="dialog"], [role="alertdialog"])');

function commandsOf(s: Shell): Record<AppCommand, (inBrowser: boolean) => void> {
  return {
    "next-chat": () => s.openNeighbor(1),
    "previous-chat": () => s.openNeighbor(-1),
    // The terminal's tab in front, the column shown; once it's there, the column hides.
    "toggle-terminal": () => {
      if (s.cwd === null) return;
      if (s.sideShown && frontTab(s, false)?.kind === "terminal") s.hideSide();
      else s.openBeside((p) => openSide(p, "terminal"));
    },
    "toggle-side": s.toggleSide,
    "new-task": () => s.newTask(),
    "new-agent": s.addAgent,
    // Where the user is: the main area, or the column beside it (docs/design.md, Find).
    find: (inBrowser) => findCommand("find", inBrowser),
    "find-next": (inBrowser) => findCommand("find-next", inBrowser),
    "find-previous": (inBrowser) => findCommand("find-previous", inBrowser),
    // ⌘K: the chats' search, or shut again.
    "search-chats": () => s.setSearching((open) => !open),
    // The column beside the chat's tab in front, when the user's there.
    "close-pane": (inBrowser) => {
      const front = tabToClose(s, inBrowser);
      if (front && !covered()) s.closeSideTab(front.key);
    },
    // The tab in front where the user is: beside the chat, its tab (in Files, the file in front), or beside a bot's page, its
    // Transcript; over a task, the tab shown, as its × does (asking first: an agent and its branch, or the Main agent, go);
    // elsewhere (or on a tab with no ×) a page goes back, as its Back does.
    "close-tab": (inBrowser) => {
      if (covered()) return;
      const front = tabToClose(s, inBrowser);
      if (front?.kind === "files" && front.active) return void closeFileTab(front.active, s.confirm, (file) => s.updatePanes((p) => closeFile(p, file)));
      if (front) return s.closeSideTab(front.key);
      const beside = userAt() && document.querySelector<HTMLButtonElement>(".bot-transcript .side-tab-close");
      const shownTab = beside || document.querySelector<HTMLButtonElement>(".main-header .main-tab-item.selected .main-tab-close");
      if (shownTab) shownTab.click();
      else s.goBack();
    },
  };
}

// Typing with nothing to type into focused (the page, or a button, like a sidebar row's) types into the chat's input box.
function typeIntoChat(event: KeyboardEvent) {
  dictationShortcut(event);
  if ([event.defaultPrevented, event.isComposing, event.metaKey, event.ctrlKey, event.altKey, event.key.length !== 1].some(Boolean)) return;
  const focused = document.activeElement;
  const onButton = focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement;
  if (focused && focused !== document.body && !onButton) return;
  // A button takes Space as a click; menus, dialogs and lists take keys of their own.
  if (onButton && (event.key === " " || focused.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]'))) return;
  const box = document.querySelector<HTMLTextAreaElement>(".conversation .composer textarea, .kanban .composer textarea, .remote-task .composer textarea");
  // Focused as the key goes down, the box gets the character.
  if (box && !box.disabled) box.focus();
}

function listen<K extends keyof WindowEventMap>(type: K, handler: (event: WindowEventMap[K]) => void, capture = false) {
  window.addEventListener(type, handler, capture);
  return () => window.removeEventListener(type, handler, capture);
}

/** Each column without the tab of browser tab `id`, which its agent closed. */
const withoutBrowser = (s: Shell, id: string) =>
  s.setSides((sides) => {
    const key = `browser:${id}`;
    const has = (side: (typeof sides)[string]) => tabsOf(side.panes).some((t) => t.key === key);
    if (!Object.values(sides).some(has)) return sides;
    return Object.fromEntries(Object.entries(sides).map(([k, side]) => [k, has(side) ? withPanes(side, closeSide(side.panes, key)) : side]));
  });

/** A bot renamed, in its row on the board or its title on its page: at once, then saved. */
export const renameBot = (id: string, name: string) =>
  void updateState(() => api.renameRepoReviewer(id, name), (st) => ({ ...st, repoReviewers: st.repoReviewers.map((r) => (r.id === id ? { ...r, name } : r)) })).catch(report);

export function useShellActions(s: Shell) {
  // The tab each link opened beside each chat (by the chat's key and the link's address; its page's id, null while it's
  // made): clicked again, the link brings that tab to the front, as a browser goes to a page that's open.
  const [linkTabs] = useState(() => new Map<string, { id: string | null }>());
  const actions = useStableCallbacks({ ...projectActions(s), ...taskActions(s), ...archivedActions(s), ...projectDeleteActions(s), ...besideActions(s, linkTabs), ...boxActions(s), closeBrowser: (id: string) => withoutBrowser(s, id), closeManager: () => closeManager(s) });
  // ⌘← and ⌘→: back and forward, wherever the keys aren't a field's or a menu's.
  useBackKeys(s);
  const sideActions = useStableCallbacks({
    /** A tab of the column's, picked: in front; a side chat's, its input box ready to type in. */
    show: (key: string) => {
      s.updatePanes((p) => showKey(p, key));
      if (tabsOf(s.panes).some((t) => t.key === key && t.kind === "chat")) focusSideChat();
    },
    /** The column shown changed; or the one `key` (a tab kept drawn's, which may be shown elsewhere by the time it's changed). */
    update: (change: (panes: Panes) => Panes, key?: string) => s.updatePanes(s.byUser(change, key), key),
    close: s.closeSideTab,
    /** The new tab `key` a browser tab, its page made first, for the tab shown now, wherever the user is by then. */
    openBrowser: (key: string) => {
      const owner = s.sideKey;
      void api.browserOpen(s.shownKey).then((id) => s.updatePanes((p) => chooseBrowser(p, key, id), owner), report);
    },
    newChat: (key: string) => newSideChat(s, key),
  });
  useEffect(() => {
    const offs = [
      // A reply started or ended, or a tool call started or stopped waiting: the state's read again; now too, for what
      // changed while the window read what it first shows.
      on("state:changed", () => void queryClient.invalidateQueries({ queryKey: stateKey })),
      on("saved-keys:changed", () => {
        void queryClient.invalidateQueries({ queryKey: ["saved-keys"] });
        void queryClient.invalidateQueries({ queryKey: ["env-vars"] });
      }),
      on("ai:changed", () => void queryClient.invalidateQueries({ queryKey: aiSettingsKey })),
      on("worktree:changed", (worktree) => refreshWorktree(queryClient, worktree)),
      on("browser:state", (id, browser) => queryClient.setQueryData(["browser", id], browser)),
      on("panel:show", (_panel, threadId) => actions.openBesideChat(threadId, (p) => openSide(p, "terminal"), "agent")),
      // By the user: a preview's link, clicked.
      on("browser:opened", (threadId, id, by) => actions.openBesideChat(threadId, (p) => openBrowser(p, id), by === "user" ? "link" : by)),
      on("browser:closed", (id) => actions.closeBrowser(id)),
      on("chat:open", (threadId) => actions.openChat(threadId)),
      on("chat:review", (id) => actions.reviewRequest(id)),
      on("chat:reply", (threadId) => void import("./chat").then((chat) => chat.replyToSaved(threadId)).catch(report)),
      on("chat:saved", (threadId) => void import("./chat").then((chat) => chat.showSaved(threadId)).catch(report)),
      on("settings:open", () => actions.openSettings()),
      on("settings:billing", () => actions.openBilling()),
      on("app:command", (command, inBrowser) => actions.command(command, inBrowser)),
      listen("keydown", typeIntoChat, true),
      // A web link clicked anywhere opens beside the chat; ⌘-clicked (Ctrl, off a Mac), in the system's browser.
      listen("click", (event) => {
        const href = event.target instanceof Element ? event.target.closest("a[href]")?.getAttribute("href") : null;
        if (!href || !/^https?:\/\//i.test(href) || event.defaultPrevented || event.button !== 0) return;
        event.preventDefault();
        if (platform === "darwin" ? event.metaKey : event.ctrlKey) void api.openExternal(href).catch(report);
        else actions.openUrl(href);
      }),
      listen("void:open-link", ({ detail }) => (detail.outside ? void api.openExternal(detail.url).catch(report) : actions.openUrl(detail.url))),
      listen("void:open-chat", ({ detail }) => typeof detail === "string" ? actions.openChat(detail) : actions.openRemote(detail.taskId, detail.chatId)),
    ];
    void api.settingsReady(true);
    void queryClient.invalidateQueries({ queryKey: stateKey });
    // Read as the window opens (again after signing in), for the chats it makes.
    void queryClient.prefetchQuery(chatOriginQuery);
    return () => {
      void api.settingsReady(false);
      for (const off of offs) off();
    };
  }, [actions]);
  return { actions, sideActions };
}

export type ShellActions = ReturnType<typeof useShellActions>["actions"];

export type SideActions = ReturnType<typeof useShellActions>["sideActions"];
