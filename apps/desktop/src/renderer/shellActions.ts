import type { FileUIPart } from "ai";
import { useEffect, useState } from "react";
import type { AgentThread, AppCommand, BrowserState, ProjectSetup, RepoReviewer, TeamProjectLink, ThreadInfo } from "../shared/types";
import { api, on, platform } from "./api";
import { attachmentKey } from "./attachmentFiles";
import { useBackKeys } from "./backKeys";
import { openChatRequest, openFromPopup } from "./ChatRequests";
import { archivedActions, inviteActions, projectDeleteActions } from "./archivedActions";
import { makeTask } from "./boxTasks";
import { draftKey, draftOf, setDraft } from "./composerDrafts";
import { WHY } from "./ConnectGitHub";
import { dictationShortcut } from "./Dictation";
import { whenSettingsRead } from "./SettingsModal";
import { closeFileTab } from "./fileDrafts";
import { findCommand } from "./find/state";
import { startDeleting } from "./making";
import type { NewTask } from "./NewChat";
import { addFolder, created, makeProject } from "./projectMaking";
import { archiveSession, closeTab, deleteSession } from "./sessionActions";
import type { NewProjectAsk } from "./newProject";
import { aiSettingsKey, chatOriginQuery, editThread, openWhenRead, putState, queryClient, refreshWorktree, renameProject, setProjectFolder, setUpProject, settingsProject, stateKey, unarchive, updateState, useStableCallbacks } from "./queries";
import { pageBox } from "./backKeys";
import { lightSide, revealRow } from "./moved";
import { botPage, boxAt, boxOf, showing, type Box, type Shell, type View } from "./shell";
import type { ProjectPage } from "./projectPage";
import { focusSideChat, newSideChat } from "./SideChats";
import { previewFailed } from "./previewFailed";
import { browserInto, halfAt, shownIn, sideCommands, tabMade } from "./sideKeys";
import { addBehind, chooseBrowser, closedSide, closeFile, closeSide, openBrowser, openFile, openNew, openPrLink, openSide, showKey, tabsOf, withPanes, type Panes, type SideTab } from "./sideTabs";
import { boardTarget, type Target } from "./target";
import { report, showError } from "./ui/ErrorPopups";
import { userAt, userInChat } from "./userAt";

declare global {
  interface WindowEventMap {
    /** A link clicked in an agent's visual (Widget): beside the chat, or (`outside`) in the system's browser. */
    "void:open-link": CustomEvent<{ url: string; outside: boolean }>;
    /** A chat a reply links (Markdown's ChatLink). */
    "void:open-chat": CustomEvent<string | { taskId: string; chatId: string }>;
  }
}

const PR_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/;

/** The pull request a link's to, whatever part of it (its files, a review): null for any other page. */
const pullRequestOf = (url = "") => PR_URL.exec(url)?.[0].toLowerCase() ?? null;
/** A link to a comment on a pull request, which its tab goes to (sideTabs.ts openPrLink). */
const PR_COMMENT = /\/pull\/\d+#issuecomment/;
/** One to a comment on a line of its changes (…/pull/7#discussion_r101, …/pull/7/files#r101). */
const LINE_COMMENT = /\/pull\/\d+[^#]*#(discussion_)?r\d+/;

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
      // A board stays one, All projects' too (the project's board, as View on board's), as a project's page stays its page: the
      // box where it was, its draft in it.
      s.setView(boxAt(target, view.kind === "new" && view.target.projectId !== null ? view.page : "board"));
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

function projectActions(s: Shell) {
  return {
    /** A project's page (none: All projects' board), or its board (`page`: View on board's). */
    openKanban: (projectId: string | null, page?: ProjectPage) => s.startNew(boardTarget(s.state.projects, projectId), s.setView, page),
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
    /**
     * Keep the same board except when setup finds an existing checkout with a different local id: that one's, its page or its
     * board as this one was.
     */
    setUpProject: async (projectId: string, how: ProjectSetup, onStart: () => void) => {
      const { currentTeam: teamId, me } = s.state.cloud;
      const folder = how === "clone" ? undefined : await api.pickFolder(how);
      if (folder === null) return;
      onStart();
      const here = await setUpProject(projectId, how, folder, { teamId, userId: me?.id ?? null });
      const { view } = s;
      if (here && here !== projectId && s.board?.kind === "project") s.startNew(boardTarget(s.state.projects, here), s.setView, view.kind === "new" ? view.page : undefined);
    },
    openPendingProject: (key: string) => s.setView({ kind: "making-project", key }),
    openAll: () => s.setView({ kind: "all" }),
    openRemote: s.openRemote, goBack: s.goBack, goForward: s.goForward,
    /** A PR bot's row, clicked: its page (docs/design.md, PR bots). */
    openReview: (bot: RepoReviewer) => s.setView(botPage(bot)),
    /** A PR bot deleted from its row's ⋯ on the board, asked first, as a task is. */
    removeReview: (bot: RepoReviewer) =>
      void (async () => {
        if (!(await s.confirm({ title: `Delete “${bot.name}”?`, description: bot.teamId ? "This deletes it for the whole team, with its instructions and what it learned. It can’t be undone." : "This deletes its instructions and what it learned. It can’t be undone.", action: "Delete", danger: true }))) return;
        await updateState(() => api.deleteRepoReviewer(bot.id), (st) => ({ ...st, repoReviewers: st.repoReviewers.filter((r) => r.id !== bot.id) }));
      })().catch(report),
    /** A PR bot renamed in its row on the board (renameReview, as its title on its page is). */
    renameReview,
    /** A new PR bot in a project (its board's PR bots' +): its onboarding, over the board (docs/design.md, PR bots). */
    newReview: (projectId: string) => s.setNewReviewFor(projectId),
    openProjectSettings: (teamId: string | null, link: TeamProjectLink) =>
      void settingsProject(s.state.cloud, teamId, link).then((project) => s.setProjectSettingsFor(project.id), report),
    // A project's menus' Project settings: Settings › Team, its row lit, which opens its settings (the user's call, Dec 31).
    showProjectInSettings: (projectId: string) => s.settingsAt({ to: "team-project", projectId }),
    openSettings: () => whenSettingsRead(() => s.setSettingsOpen(true)),
    // Add provider (the model menu's +, the input box's): Settings › Providers, their list to add one from open, its search
    // focused.
    openApiKeys: () => s.settingsAt({ to: "add-provider" }),
    ...inviteActions(s),
    openChatRequests: () => void openChatRequest(s).catch(report),
    reviewRequest: (id: string) => void openChatRequest(s, id).catch(report),
    openPopup: (chatId: string, teamId: string | null) => void openFromPopup(s, chatId, teamId).catch(report),
    /** Invite people…'s New team: Settings › Team, its New team's field open, focused. */
    openNewTeam: () => s.settingsAt({ to: "new-team" }),
    openBilling: () => s.settingsAt({ to: "team-billing" }),
    newTask: s.newTask,
    newTaskIn: s.newTaskIn,
    // Settings' (its Archived sessions, Archived sidebar items and Projects).
    renameProject, setProjectFolder, unarchive,
  };
}

/** A closed chat's Delete (Settings), asked first: gone at once. */
async function removeChat(s: Shell, id: string) {
  const chat = s.state.threads.find((t) => t.id === id);
  const gone = chat ?? s.state.closedBackgroundAgents.find((t) => t.id === id);
  if (!gone) return;
  const description = chat ? "Deletes the chat. Can’t be undone." : "Deletes this background agent’s chat and any worktree and local branch created for it. Can’t be undone.";
  if (!(await s.confirm({ title: `Delete “${gone.title}”?`, description, action: "Delete", danger: true }))) return;
  s.leaveChat(id);
  const done = startDeleting({ chat: id });
  try {
    putState(await api.deleteThread(id));
  } catch (err) {
    void queryClient.invalidateQueries({ queryKey: stateKey });
    throw err;
  } finally {
    done();
  }
}

function taskActions(s: Shell) {
  return {
    archiveSession: (id: string) => void archiveSession(s, id).catch(report),
    deleteSession: (id: string, asked = false) => removeOnce(id, () => deleteSession(s, id, asked)),
    /** A tab's ×, any session's (sessionActions.ts). */
    closeTab: (id: string) => removeOnce(id, () => closeTab(s, id)),
    /** A chat opened; `alongside`, what else opening it changes, then too. */
    openChat: (threadId: string, alongside?: () => void) => {
      const chat = s.state.threads.find((t) => t.id === threadId);
      if (!chat) return;
      // A chat closed reopens as it's opened; one whose worktree's archived (its session's, archived with it) opens only to
      // read, its Archived notice's Restore bringing them back (boardStatus.tsx restoreOf).
      const away = chat.worktreePath !== null && s.state.projects.some((p) => p.id === chat.projectId && p.archived.some((w) => w.path === chat.worktreePath));
      s.openThread(threadId, () => {
        if (chat.archivedAt && !away) editThread(chat.id, () => api.archiveThread(chat.id, false), reopened);
        alongside?.();
      });
    },
    remove: (id: string) => removeOnce(id, () => removeChat(s, id)),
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
    /**
     * A pull request in a PR tab beside the chat shown, any other page in a browser tab of its own; either way in front. In the
     * system's browser where neither would show it: with no chat shown, so no column (a bot's page, a shared task's), or a link
     * (`from`, what was clicked) in a pull request to that pull request, here already, or a part of it but a comment; or one to a
     * line's comment, which Files changed couldn't go to: its files' lines are drawn only as they come near the view.
     */
    openUrl: (url: string, from?: Element) => {
      const pr = pullRequestOf(url);
      const here = pr !== null && pr === pullRequestOf(from?.closest<HTMLElement>("[data-pull-request]")?.dataset.pullRequest);
      if ((here && !PR_COMMENT.test(url)) || (pr !== null && LINE_COMMENT.test(url)) || s.shownKey === null) return void api.openExternal(url).catch(report);
      if (PR_URL.test(url)) return s.openBeside((p) => openPrLink(p, url));
      const owner = s.sideKey;
      const link = `${owner}\n${address(url)}`;
      const made = linkTabs.get(link);
      // Open already beside this chat (the tab this link opened, or another on its page): that tab to the front. Still being
      // made (a double click's second): it shows once it's made.
      const tabs = tabsOf((s.sides[owner] ?? closedSide).panes).flatMap((t) => (t.kind === "browser" ? [t] : []));
      const open = tabs.find((t) => t.id === made?.id) ?? tabs.find((t) => address(queryClient.getQueryData<BrowserState>(["browser", t.id])?.url ?? "") === address(url));
      if (made?.id === null) return;
      if (open) return s.openBeside((p) => showKey(p, open.key), owner);
      const tab: { id: string | null } = { id: null };
      linkTabs.set(link, tab);
      void api.browserOpen(s.shownKey).then(
        (id) => {
          tab.id = id;
          tabMade(id, url);
          // It says it's empty after all, if it can't go there.
          void api.browserNavigate(id, url).catch(() => queryClient.invalidateQueries({ queryKey: ["browser", id] }));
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
    /** A tab opened beside a chat, in its own column (a side chat's, its chat's): by the user, or by its agent, wherever the user is, who stays there. */
    openBesideChat: (threadId: string, change: (panes: Panes) => Panes, by: "user" | "agent" = "user") => {
      const key = s.state.threads.find((t) => t.id === threadId)?.sideOf ?? threadId;
      if (by === "agent") s.updatePanes(change, key, true);
      else s.openBeside(change, key);
    },
    /** Another agent's chat, continued: its board's box shown, the chat attached to its draft. */
    continueChat: (file: FileUIPart) => {
      if (s.view.kind !== "agent" || !s.at) return;
      const key = draftKey(s.at);
      setDraft(key, { files: withFile(file)(draftOf(key).files) });
      s.startNew(s.at);
    },
    /** A chat's column beside it again, if it was full screen. */
    leaveFull: (threadId: string) => s.fillSide(false, threadId),
    command: (command: AppCommand, inBrowser: boolean) => commandsOf(s)[command](inBrowser),
  };
}

/**
 * The column's tab in front where the user is (userAt.ts; docs/design.md, The side column): split, the one shown in their half
 * (a browser tab's page having the focus, the half showing a page); else, or with them elsewhere, the top half's.
 */
const frontTab = (s: Shell, inBrowser: boolean): SideTab | undefined => shownIn((halfAt(s, inBrowser) === "low" && s.panes.low) || s.panes);
/** Whether the user's in that column, or a browser tab's page in it; full screen, there's nowhere else to be. */
const inColumn = (s: Shell, inBrowser: boolean) => (inBrowser || userAt() !== null || s.sideFull) && s.sideShown;

/** The tab beside the chat ⌘W and ⌘\ close: the one in front where the user is, if that's in the column (or a browser tab's page). */
const tabToClose = (s: Shell, inBrowser: boolean) => (inColumn(s, inBrowser) ? frontTab(s, inBrowser) : undefined);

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
      else (s.sideShown ? s.openBeside : s.showBeside)((p) => openSide(p, "terminal"));
    },
    "toggle-side": s.toggleSide,
    "new-task": () => s.newTask(),
    // Where the user is, as ⌘W closes: a new tab in the column beside the chat, else a new agent's (Andrew's and Mathew's latest
    // call, Jan 1). Not under a dialog.
    "new-agent": (inBrowser) => {
      if (covered()) return;
      if (!inColumn(s, inBrowser)) return s.addAgent();
      s.updatePanes(s.byUser((p) => openNew(p, halfAt(s, inBrowser))));
    },
    // Where the user is: the main area, or the column beside it (docs/design.md, Find).
    find: (inBrowser) => findCommand("find", inBrowser),
    "find-next": (inBrowser) => findCommand("find-next", inBrowser),
    "find-previous": (inBrowser) => findCommand("find-previous", inBrowser),
    // ⌘K: the chats' search, or shut again.
    "search-chats": () => s.setSearching((open) => !open),
    // The column's own: ⌥⌘T and ⌘;.
    ...sideCommands(s),
    // The column beside the chat's tab in front, when the user's there.
    "close-pane": (inBrowser) => {
      const front = tabToClose(s, inBrowser);
      if (front && !covered()) s.closeSideTab(front.key);
    },
    // The tab in front where the user is: beside the chat, its tab (in Files, the file in front), or beside a PR bot's page,
    // its Transcript; over a session with other tabs, the tab shown, as its × does (asking first: its session's archived). One
    // with none, or a teammate's (no tab of it yours to close), is left for its project's page, nothing archived. Elsewhere
    // (or on a tab with no ×) a page goes back, as Back does; a board, nowhere.
    "close-tab": (inBrowser) => {
      if (covered()) return;
      const front = tabToClose(s, inBrowser);
      if (front?.kind === "files" && front.active) return void closeFileTab(front.active, s.confirm, (file) => s.updatePanes((p) => closeFile(p, file)));
      if (front) return s.closeSideTab(front.key);
      const beside = userAt() && document.querySelector<HTMLButtonElement>(".bot-transcript .side-tab-close");
      if (beside) return beside.click();
      if (s.back && (s.view.kind === "remote" || s.agentChats?.length === 0)) return s.openCrumb("project");
      const shownTab = document.querySelector<HTMLButtonElement>(".main-header .main-tab-item.selected .main-tab-close");
      if (shownTab) shownTab.click();
      else if (!s.board) s.goBack();
    },
  };
}

/** ⌘V (Ctrl+V off a Mac). */
const pastes = (event: KeyboardEvent) => event.key.toLowerCase() === "v" && !event.altKey && (platform === "darwin" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey);

/** A character, no shortcut. */
const isTyped = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1;

// Typing or pasting with nothing to type into focused (the page, one come to by ⌘←, or a button, like a sidebar row's) goes into the chat's input box.
function typeIntoChat(event: KeyboardEvent) {
  dictationShortcut(event);
  if (event.defaultPrevented || event.isComposing || !(pastes(event) || isTyped(event))) return;
  const focused = document.activeElement;
  const onButton = focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement;
  if (focused && focused !== document.body && !onButton) return;
  // A button takes Space as a click; menus, dialogs and lists take keys of their own.
  if (onButton && (event.key === " " || focused.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]'))) return;
  // Focused as the key goes down, the box gets the character, or what's pasted.
  pageBox()?.focus();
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

/** A PR bot renamed, in its row on the board or its title on its page: at once, then saved. */
export const renameReview = (id: string, name: string) =>
  void updateState(() => api.renameRepoReviewer(id, name), (st) => ({ ...st, repoReviewers: st.repoReviewers.map((r) => (r.id === id ? { ...r, name } : r)) })).catch(report);

/** What's picked in a New tab beside the chat, or in an empty browser tab there. */
function newTabActions(s: Shell) {
  return {
    openBrowser: (key: string, behind = false) => browserInto(s, key, behind),
    /** What's picked in the tab `key` with ⌘ or ⇧ held, in a tab behind (addBehind), lit, made now or there already, so the click shows where it went. */
    behind: (key: string, tab: SideTab, column = s.sideKey) => {
      s.updatePanes(s.byUser((p) => addBehind(p, key, tab), column), column);
      lightSide(column, tab.key);
    },
    /** A preview picked so in the empty browser tab `from`: in a browser tab of its own. */
    previewBehind: (preview: string, chat: string | null, from: string) => {
      const owner = s.sideKey;
      void api.browserOpen(s.shownKey).then((id) => {
        tabMade(id);
        s.updatePanes((p) => chooseBrowser(p, `browser:${from}`, id, true), owner);
        lightSide(owner, `browser:${id}`);
        void api.previewOpen(preview, chat, id).catch((err: unknown) => {
          void api.browserClose(id);
          withoutBrowser(s, id);
          previewFailed(err);
        });
      }, report);
    },
    newChat: (key: string, behind = false) => newSideChat(s, key, behind),
  };
}

export function useShellActions(s: Shell) {
  // The tab each link opened beside each chat (by the chat's key and the link's address; its page's id, null while it's
  // made): clicked again, the link brings that tab to the front, as a browser goes to a page that's open.
  const [linkTabs] = useState(() => new Map<string, { id: string | null }>());
  const actions = useStableCallbacks({ ...projectActions(s), ...taskActions(s), ...archivedActions(s), ...projectDeleteActions(s), ...besideActions(s, linkTabs), ...boxActions(s), closeBrowser: (id: string) => withoutBrowser(s, id) });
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
    /** What's in one of its tabs sends the user to another: lit, if it was there already. */
    goTo: (change: (panes: Panes) => Panes, key?: string) => s.goToTab(change, key),
    close: s.closeSideTab,
    ...newTabActions(s),
    /** A PR bot's page, from a review of its in the Background tab: on its Runs, that one's row flashing, as Jump to session's does. */
    openBot: (id: string, run: string) => {
      const bot = s.state.repoReviewers.find((b) => b.id === id);
      if (!bot) return;
      userInChat();
      s.setView(botPage(bot, "runs", run));
      revealRow(`.bot-page .running-row[data-running="run:${CSS.escape(run)}"]`);
    },
  });
  useEffect(() => {
    const offs = [
      // A reply started or ended, or a tool call started or stopped waiting: the state's read again; now too, for what
      // changed while the window read what it first shows.
      on("state:changed", () => {
        void queryClient.invalidateQueries({ queryKey: stateKey });
        void queryClient.invalidateQueries({ queryKey: ["linked-previews"] });
      }),
      on("saved-keys:changed", () => {
        void queryClient.invalidateQueries({ queryKey: ["saved-keys"] });
        void queryClient.invalidateQueries({ queryKey: ["env-vars"] });
      }),
      on("ai:changed", () => void queryClient.invalidateQueries({ queryKey: aiSettingsKey })),
      on("worktree:changed", (worktree) => refreshWorktree(queryClient, worktree)),
      on("browser:state", (id, browser) => queryClient.setQueryData(["browser", id], browser)),
      on("panel:show", (_panel, threadId) => actions.openBesideChat(threadId, (p) => openSide(p, "terminal"), "agent")),
      // By the user: a preview's link, clicked.
      on("browser:opened", (threadId, id, by) => actions.openBesideChat(threadId, (p) => openBrowser(p, id), by)),
      on("browser:closed", (id) => actions.closeBrowser(id)),
      // A notification's: the chat itself is asked for, never left behind its column, full screen.
      on("chat:open", (threadId, teamId) => actions.openPopup(threadId, teamId)),
      on("chat:review", (id) => actions.reviewRequest(id)),
      on("chat:reply", (threadId) => void import("./chat").then((chat) => chat.replyToSaved(threadId)).catch(report)),
      on("chat:saved", (threadId) => void import("./chat").then((chat) => chat.showSaved(threadId)).catch(report)),
      on("settings:open", () => actions.openSettings()),
      on("settings:billing", () => actions.openBilling()),
      on("app:command", (command, inBrowser) => actions.command(command, inBrowser)),
      listen("keydown", typeIntoChat, true),
      // A web link clicked anywhere opens beside the chat (openUrl); ⌘-clicked (Ctrl, off a Mac), in the system's browser.
      listen("click", (event) => {
        const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
        const href = link?.getAttribute("href");
        if (!link || !href || !/^https?:\/\//i.test(href) || event.defaultPrevented || event.button !== 0) return;
        event.preventDefault();
        if (platform === "darwin" ? event.metaKey : event.ctrlKey) void api.openExternal(href).catch(report);
        else actions.openUrl(href, link);
      }),
      listen("void:open-link", ({ detail }) => (detail.outside ? void api.openExternal(detail.url).catch(report) : actions.openUrl(detail.url))),
      listen("void:open-chat", ({ detail }) => typeof detail === "string" ? actions.openChat(detail, () => actions.leaveFull(detail)) : actions.openRemote(detail.taskId, detail.chatId)),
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
