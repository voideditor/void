import type { FileUIPart } from "ai";
import { useEffect, useState } from "react";
import type { AgentThread, AppCommand, BrowserState, CreateThreadInput, NewProjectKind, Project, Thread } from "../shared/types";
import { api, on, platform } from "./api";
import { attachmentKey } from "./attachmentFiles";
import { NEW_TAB } from "./ChatTabs";
import { askVoidSwarm, WHY } from "./ConnectGitHub";
import { closeFileTab } from "./fileDrafts";
import { firstLine, type NewTask } from "./NewChat";
import type { NewProjectAsk } from "./newProject";
import { draftKey, draftOf, setDraft } from "./newChatDrafts";
import { addProject, editThread, openWhenRead, queryClient, refreshWorktree, renameProject, restoreWorktree, setProjectFolder, stateKey, statusQuery, unarchive, updateState, useStableCallbacks } from "./queries";
import { boxAt, closedSide, showing, taskRootOf, type Box, type Shell, type View } from "./shell";
import { chooseBrowser, closeFile, closeSide, openBrowser, openFile, openSide, type Panes } from "./sideTabs";
import { projectTarget, type Target } from "./target";
import { report, showError } from "./ui/ErrorPopups";

declare global {
  interface WindowEventMap {
    /** A link clicked in an agent's visual (Widget): beside the chat, or (`outside`) in the system's browser. */
    "void:open-link": CustomEvent<{ url: string; outside: boolean }>;
    /** A chat a reply links (Markdown's ChatLink). */
    "void:open-chat": CustomEvent<string>;
  }
}

const PR_URL = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/;

/** A page's address as browsers tell pages apart: the same page written two ways is one (a bare host gets its /). */
const address = (url: string) => URL.parse(url)?.href ?? url;

const reopened = ({ archivedAt: _, ...chat }: Thread): Thread => chat;

/** An optional prop, left out while it has no value. */
function some<K extends string, V>(key: K, value: V | null | undefined): Partial<Record<K, V>> {
  const prop: Partial<Record<K, V>> = {};
  if (value !== null && value !== undefined) prop[key] = value;
  return prop;
}

/** A chat started from a box: its page at once, quiet while its worktree and chat are made, the box emptied for the next. */
function startChat(s: Shell, target: Target, input: CreateThreadInput, title: string) {
  const from = s.view;
  const spec = !!input.spec;
  const starting: View = { kind: "starting", title, target, spec };
  s.setView(starting);
  void (async () => {
    try {
      // The chat's code too, so the chat shows with its first reply started, not a frame before.
      const [{ state: next, threadId }, { chatFor }] = await Promise.all([api.createThread(input), import("./chat")]);
      queryClient.setQueryData(stateKey, next);
      void queryClient.invalidateQueries({ queryKey: ["status", target.projectId] });
      const made = next.threads.find((t) => t.id === threadId);
      // Its task keeps the column its board had (shown if it was), and the boards' is closed and empty again.
      const owner = made ? taskRootOf(next, made).id : threadId;
      s.setSides((all) => {
        const boards = all[NEW_TAB] ?? closedSide;
        return { ...all, [owner]: { open: boards.open || (all[owner] ?? closedSide).open, panes: boards.panes }, [NEW_TAB]: closedSide };
      });
      if (from.kind === "new") s.markBox(from.target, false);
      if (s.viewNow.current === starting) s.openThread(threadId);
      if (made && !spec) void chatFor(made).regenerate();
    } catch (err) {
      // Back where it was started, what was typed back in its box (unless something else has been typed there since).
      if (!draftOf(draftKey(target))) setDraft(draftKey(target), input.text);
      if (s.viewNow.current === starting) s.setView(from);
      report(err);
    }
  })();
}

/** What a box makes: on every project's board, in the project picked in it (or none). False: nothing (GitHub not connected for a PR reviewer). */
async function makeTask(s: Shell, box: Box, target: Target, sent: { text: string; task: NewTask }): Promise<boolean> {
  const { text, task } = sent;
  const made = { title: task.title, visibility: task.visibility, ...some("priority", task.priority) };
  const input = { ...target, text, files: box.files, spec: s.aiSettings?.mode === "spec", ...made, ...some("model", s.aiSettings?.model) };
  // A PR reviewer or a recurring task: a project's.
  const inProject = () => {
    if (!target.projectId) throw new Error("PR reviewers and recurring tasks are a project's: make one on its board.");
    return target.projectId;
  };
  switch (task.kind) {
    case "run":
      startChat(s, target, { ...input, ...some("worktreeName", box.send?.worktreeName) }, task.title || box.send?.worktreeName || firstLine(text));
      return true;
    case "backlog": {
      queryClient.setQueryData(stateKey, (await api.createThread({ ...input, start: false })).state);
      if (box.files.length) s.setView((current) => (current?.kind === "new" ? { ...current, files: [] } : current));
      return true;
    }
    case "reviewer":
      return makeReviewer(s, inProject(), task.title, text);
    // A recurring task: a task as any other, made now (opened, as one run is), and again every hour, day or week.
    case "recurring": {
      const { state: next, threadId } = await api.addRecurring({ projectId: inProject(), text, every: task.every, ...made });
      queryClient.setQueryData(stateKey, next);
      if (threadId) s.openThread(threadId);
      return true;
    }
  }
}

/**
 * A PR reviewer: GitHub connected first (reviewers find whose pull requests are whose by it); made, its project's settings,
 * which list them, open, and void-swarm's access to the repository's asked for. Not connected, nothing's made: false.
 */
async function makeReviewer(s: Shell, projectId: string, name: string, instructions: string): Promise<boolean> {
  // Void's servers out of reach, saving it says so: GitHub isn't asked for first.
  if (s.state.cloud.available && !(await s.connectGitHub(WHY.reviewer))) return false;
  await updateState(() => api.addRepoReviewer({ projectId, name, instructions, runs: "pr" }));
  s.setProjectSettingsFor(projectId);
  await askVoidSwarm(s.confirm, s.state.projects.find((p) => p.id === projectId)?.repo ?? null);
  return true;
}

async function agentChatFile(agentThread: AgentThread): Promise<FileUIPart> {
  const [messages, { chatFile }] = await Promise.all([api.readAgentThread(agentThread.agent, agentThread.id), import("./chatFile")]);
  return chatFile(agentThread, messages);
}

function boxActions(s: Shell) {
  /** The box's files changed (the box shown as it is). */
  const changeFiles = (change: (files: FileUIPart[]) => FileUIPart[]) =>
    s.setView((current) => {
      const shown = current ?? s.view;
      if (shown.kind !== "new") return shown;
      const files = change(shown.files);
      return files === shown.files ? shown : { ...shown, files };
    });
  return {
    changeFiles,
    attachAgentChat: (agentThread: AgentThread) =>
      void agentChatFile(agentThread).then((file) => changeFiles((files) => (files.some((f) => f.filename === file.filename) ? files : [...files, file])), report),
    /** Another place picked in the box, what it sends and its files going with it; on every project's board, it stays, its box in the project picked. */
    moveBox: (target: Target) => {
      const { view } = s;
      if (view.kind === "all") return s.setView({ kind: "all", pick: target });
      if (view.kind !== "new") return;
      s.markBox(view.target, false);
      s.markBox(target, true);
      s.setView({ ...view, target });
    },
    makeTask: (box: Box, target: Target, text: string, task: NewTask) => makeTask(s, box, target, { text, task }),
  };
}

/** Asked first: a worktree deleted (and with it what its detail says), its name if it's to go. */
async function deletion(s: Shell, projectId: string, worktreePath: string) {
  const { label, detail } = await api.worktreeDeletion(projectId, worktreePath);
  return (await s.confirm({ title: `Delete “${label}”?`, description: detail, action: "Delete", danger: true })) ? label : null;
}

/** A project made: its row and its board at once, quiet while its folder (and its GitHub repository) is made; then the project's own. */
function createProject(s: Shell, name: string, how: NewProjectKind) {
  const key = `project:${Date.now()}:${Math.random()}`;
  const from = s.view;
  s.setMakingProjects((all) => [...all, { key, name }]);
  s.setView({ kind: "making-project", key });
  const done = (go: () => void) => {
    s.setMakingProjects((all) => all.filter((p) => p.key !== key));
    const shown = s.viewNow.current;
    if (shown.kind === "making-project" && shown.key === key) go();
  };
  void api.createProject(name, how).then(
    ({ state: next, projectId, error }) => {
      queryClient.setQueryData(stateKey, next);
      done(() => s.startNew(projectTarget(projectId)));
      if (error) report(new Error(error));
    },
    (err: unknown) => {
      done(() => s.setView(from));
      report(err);
    },
  );
}

function projectActions(s: Shell) {
  return {
    openKanban: (projectId: string | null) => s.startNew(projectTarget(projectId)),
    /** New project's choice (the sidebar's menu's, the task box's project picker's): its name asked for in the sidebar's list, or a folder added. */
    askNewProject: (what: NewProjectAsk) => {
      if ("name" in what) return s.setNaming(what.name);
      void addProject(what.add).then((projectId) => projectId && s.startNew(projectTarget(projectId)));
    },
    /** The new project's name, typed in the sidebar's list (null, none); one on GitHub, made once GitHub's connected. */
    nameProject: (name: string | null) => {
      const how = s.naming;
      s.setNaming(null);
      if (!name || !how) return;
      if (how === "local") return createProject(s, name, how);
      void s.connectGitHub(WHY.newRepo(name)).then((connected) => connected && createProject(s, name, how));
    },
    /** Nothing on disk goes: a project with a folder comes back, chats and all, when that folder's added again. */
    removeProject: (projectId: string) =>
      void (async () => {
        const project = s.state.projects.find((p) => p.id === projectId);
        const description = "Are you sure you want to remove this project from the sidebar?";
        if (!project || !(await s.confirm({ title: `Remove “${project.name}”?`, description, action: "Remove" }))) return;
        // What's shown there goes with it, not after: the first project's board, as at the start.
        s.setView((current) => (showing(s.state, current, projectId) ? null : current));
        await updateState(
          () => api.removeProject(projectId),
          (st) => ({ ...st, projects: st.projects.filter((p) => p.id !== projectId), threads: st.threads.filter((t) => t.projectId !== projectId) }),
        );
      })().catch(report),
    openPendingProject: (key: string) => s.setView({ kind: "making-project", key }),
    openAll: () => s.setView({ kind: "all" }),
    openRemote: (taskId: string) => s.setView({ kind: "remote", taskId }),
    openProjectSettings: (projectId: string) => s.setProjectSettingsFor(projectId),
    openSettings: () => s.setSettingsOpen(true),
    openApiKeys: () => s.settingsAt("providers"),
    openShare: () => s.setInviting(true),
    /** Invite people…'s Create a new team: Settings › Team, as far down as its Create a new team. */
    openNewTeam: () => s.settingsAt("new-team"),
    newTask: s.newTask,
    // Settings' (its Closed chats, Worktrees and Projects).
    renameProject, setProjectFolder, restoreWorktree, unarchive,
  };
}

function taskActions(s: Shell) {
  /**
   * Has the worktree's agent do `text`, with `files` (in spec mode, as a new item): the chat shown, if it's there, else the one
   * there written in last. With none there, a box sends it (keeping what's open beside the chat shown, if it's there).
   */
  const instructIn = (projectId: string, worktreePath: string, text: string, files: FileUIPart[]) => {
    const there = (t: Thread | undefined): t is Thread => !!t && t.projectId === projectId && t.worktreePath === worktreePath && !t.archivedAt;
    const chat = there(s.thread) ? s.thread : s.state.threads.filter(there).sort((a, b) => b.updatedAt - a.updatedAt).at(0);
    const here = s.at?.projectId === projectId && s.at.worktreePath === worktreePath;
    if (!chat) return s.startNew({ projectId, worktreePath }, { id: Date.now(), text, worktreeName: "" }, files, here ? s.panes : undefined);
    // In either mode: the agent gets it in its reply going, or in one of its own.
    void updateState(() => api.sendSpec(chat.id, text, files)).catch(report);
  };
  return {
    instructIn,
    mergeBranches: (projectId: string, task: string) =>
      void (async () => {
        const project = s.state.projects.find((p) => p.id === projectId);
        const worktree = project?.worktrees.find((w) => w.path === task);
        const skill = (await queryClient.ensureQueryData({ queryKey: ["skills"], queryFn: api.skills })).find((k) => k.id === "merge-worktrees");
        if (!project || !worktree || !skill) return;
        const message = skill.content.replaceAll("{branch}", worktree.branch ?? worktree.label).replaceAll("{base}", project.defaultBranch ?? "the default branch");
        instructIn(projectId, task, message.trim(), []);
      })().catch(report),
    archiveWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const worktree = s.state.projects.find((p) => p.id === projectId)?.worktrees.find((w) => w.path === worktreePath);
        if (!worktree) return;
        // With uncommitted changes, ask first (they stay in its folder either way), as the window has them: reading them
        // again here would leave its row a frame after its menu's gone.
        const status = queryClient.getQueryData(statusQuery(projectId).queryKey)?.[worktreePath];
        const description = `This worktree has uncommitted changes (+${status?.added} −${status?.removed}). Are you sure you want to archive it?`;
        if (status && status.added + status.removed > 0 && !(await s.confirm({ title: `Archive “${worktree.label}”?`, description, action: "Archive" }))) return;
        if (showing(s.state, s.view, projectId, worktreePath)) s.startNew(projectTarget(projectId));
        const archive = (p: Project) => ({ ...p, worktrees: p.worktrees.filter((w) => w.path !== worktreePath), archived: [...p.archived, worktree] });
        await updateState(() => api.archiveWorktree(projectId, worktreePath, true), (st) => ({ ...st, projects: st.projects.map((p) => (p.id === projectId ? archive(p) : p)) }));
      })().catch(report),
    deleteWorktree: (projectId: string, worktreePath: string) =>
      void (async () => {
        const label = await deletion(s, projectId, worktreePath);
        if (label === null) return;
        try {
          const { state: next, deleted } = await api.deleteWorktree(projectId, worktreePath);
          queryClient.setQueryData(stateKey, next);
          if (deleted) s.setView((current) => (showing(s.state, current, projectId, worktreePath) ? boxAt(projectTarget(projectId)) : current));
        } catch (err) {
          void queryClient.invalidateQueries({ queryKey: stateKey });
          showError(`Couldn’t delete “${label}”`, err);
        } finally {
          void queryClient.invalidateQueries({ queryKey: ["status", projectId] });
        }
      })().catch(report),
    /** An agent on a branch's ×: its branch deleted, asking first; if it was shown, its task's own chat shows. */
    removeAgent: (projectId: string, branch: string) =>
      void (async () => {
        const { thread, taskRoot } = s;
        if ((await deletion(s, projectId, branch)) === null) return;
        const { state: next } = await api.deleteWorktree(projectId, branch);
        queryClient.setQueryData(stateKey, next);
        void queryClient.invalidateQueries({ queryKey: ["status", projectId] });
        if (thread?.worktreePath === branch && taskRoot) s.openThread(taskRoot.id);
      })().catch(report),
    openChat: (threadId: string) => {
      const chat = s.state.threads.find((t) => t.id === threadId);
      if (!chat) return;
      if (chat.archivedAt) editThread(chat.id, () => api.archiveThread(chat.id, false), reopened);
      s.openThread(threadId);
    },
    remove: (threadId: string) => {
      const gone = s.state.threads.find((t) => t.id === threadId);
      if (!gone) return;
      void (async () => {
        if (!(await s.confirm({ title: `Delete “${gone.title}”?`, description: "This can’t be undone.", action: "Delete", danger: true }))) return;
        const next = await api.deleteThread(threadId);
        s.leaveChat(gone.id);
        queryClient.setQueryData(stateKey, next);
      })().catch(report);
    },
  };
}

function besideActions(s: Shell, linkTabs: Map<string, { id: string | null }>) {
  return {
    runCommand: (command: string) => {
      if (!s.cwd) return;
      s.openBeside((p) => openSide(p, "terminal"));
      void api.terminalRun(s.cwd, command).catch(report);
    },
    /** A file a reply linked: its tab beside the chat, at the line, for the task shown now, wherever the user is once it's read. */
    openFile: (file: string, line: number | null) => {
      const key = s.sideKey;
      openWhenRead(queryClient, file, () => s.openBeside((p) => openFile(p, file, line), key));
    },
    /** A pull request in a PR tab beside the chat shown, any other page in a browser tab of its own; either way in front. */
    openUrl: (url: string) => {
      if (PR_URL.test(url)) return s.openBeside((p) => openSide(p, "pr", url));
      const owner = s.sideKey;
      const link = `${owner}\n${address(url)}`;
      const made = linkTabs.get(link);
      // Open already beside this chat (the tab this link opened, or another on its page): that tab to the front. Still being
      // made (a double click's second): it shows once it's made.
      const tabs = (s.sides[owner] ?? closedSide).panes.side.flatMap((t) => (t.kind === "browser" ? [t] : []));
      const open = tabs.find((t) => t.id === made?.id) ?? tabs.find((t) => address(queryClient.getQueryData<BrowserState>(["browser", t.id])?.url ?? "") === address(url));
      s.openBeside((p) => (open && made?.id !== null ? { ...p, shown: open.key } : p));
      if (open || made?.id === null) return;
      const tab: { id: string | null } = { id: null };
      linkTabs.set(link, tab);
      void api.browserOpen(s.shownKey).then(
        (id) => {
          tab.id = id;
          void api.browserNavigate(id, url).catch(() => {});
          s.updatePanes((p) => openBrowser(p, id), owner);
        },
        (err: unknown) => {
          linkTabs.delete(link);
          report(err);
        },
      );
    },
    openAttachment: (file: FileUIPart) => s.openBeside((p) => openFile(p, attachmentKey(file), null)),
    /** What a chat's agent opens beside it, in its task's column, wherever the user is when it does. */
    openBesideChat: (threadId: string, change: (panes: Panes) => Panes) => {
      const chat = s.state.threads.find((t) => t.id === threadId);
      s.openBeside(change, chat ? taskRootOf(s.state, chat).id : threadId);
    },
    continueChat: (file: FileUIPart) => s.view.kind === "agent" && s.at && s.startNew(s.at, null, [file]),
    command: (command: AppCommand, inBrowser: boolean) => commandsOf(s)[command](inBrowser),
  };
}

/** Where the user last clicked or moved the focus: the column beside the chat, or anywhere else. ⌘W closes a tab there. */
let lastArea: "side" | "main" = "main";
const noteArea = (event: Event) => {
  lastArea = event.target instanceof Element && event.target.closest('[data-pane="side"]') ? "side" : "main";
};

function commandsOf(s: Shell): Record<AppCommand, (inBrowser: boolean) => void> {
  return {
    "next-chat": () => s.openNeighbor(1),
    "previous-chat": () => s.openNeighbor(-1),
    // The terminal's tab in front, the column shown; once it's there, the column hides.
    "toggle-terminal": () => {
      if (s.cwd === null) return;
      if (s.sideShown && s.panes.side.find((t) => t.key === s.panes.shown)?.kind === "terminal") s.hideSide();
      else s.openBeside((p) => openSide(p, "terminal"));
    },
    "toggle-side": s.toggleSide,
    "new-task": s.newTask,
    "new-agent": s.addAgent,
    // The column beside the chat, when it has the focus (a browser tab's page has it outside this page).
    "close-pane": (inBrowser) => {
      const pane = inBrowser ? "side" : document.activeElement?.closest<HTMLElement>("[data-pane]")?.dataset.pane;
      if (pane === "side" && s.sideShown && s.panes.shown) s.closeSideTab(s.panes.shown);
    },
    // The tab in front where the user is, beside the chat (in Files, the file in front); elsewhere a page goes back, as its
    // Back does (a task's chats stay its).
    "close-tab": (inBrowser) => {
      const front = s.panes.side.find((t) => t.key === s.panes.shown);
      if (!((inBrowser || lastArea === "side") && s.sideShown && front)) {
        s.goBack();
      } else if (front.kind === "files" && front.active) void closeFileTab(front.active, s.confirm, (file) => s.updatePanes((p) => closeFile(p, file)));
      else s.closeSideTab(front.key);
    },
  };
}

// Typing with nothing to type into focused (the page, or a button, like a sidebar row's) types into the chat's input box.
function typeIntoChat(event: KeyboardEvent) {
  if ([event.defaultPrevented, event.isComposing, event.metaKey, event.ctrlKey, event.altKey, event.key.length !== 1].some(Boolean)) return;
  const focused = document.activeElement;
  const onButton = focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement;
  if (focused && focused !== document.body && !onButton) return;
  // A button takes Space as a click; menus, dialogs and lists take keys of their own.
  if (onButton && (event.key === " " || focused.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tree"]'))) return;
  const box = document.querySelector<HTMLTextAreaElement>(".conversation .composer textarea, .kanban .composer textarea");
  // Focused as the key goes down, the box gets the character.
  if (box && !box.disabled) box.focus();
}

/** A chat saved with a message to reply to (a task's branch's first, or one the task sent it): its reply starts, as saved. */
async function replyAsSaved(threadId: string) {
  const chat = await import("./chat");
  // The last reply may still be closing (a spec's next one asked for as it ends, say): this one waits for it.
  for (let waited = 0; chat.replyGoing(threadId) && waited < 10_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
  const saved = (await api.getState()).threads.find((t) => t.id === threadId);
  if (saved?.messages.at(-1)?.role === "user") chat.replyAsSaved(saved);
}

function listen<K extends keyof WindowEventMap>(type: K, handler: (event: WindowEventMap[K]) => void, capture = false) {
  window.addEventListener(type, handler, capture);
  return () => window.removeEventListener(type, handler, capture);
}

/** Each column without the tab of browser tab `id`, which its agent closed. */
const withoutBrowser = (s: Shell, id: string) =>
  s.setSides((sides) => {
    const key = `browser:${id}`;
    const has = (side: (typeof sides)[string]) => side.panes.side.some((t) => t.key === key);
    if (!Object.values(sides).some(has)) return sides;
    return Object.fromEntries(Object.entries(sides).map(([k, side]) => [k, has(side) ? { ...side, panes: closeSide(side.panes, key) } : side]));
  });

export function useShellActions(s: Shell) {
  // The tab each link opened beside each chat (by the chat's key and the link's address; its page's id, null while it's
  // made): clicked again, the link brings that tab to the front, as a browser goes to a page that's open.
  const [linkTabs] = useState(() => new Map<string, { id: string | null }>());
  const actions = useStableCallbacks({ ...projectActions(s), ...taskActions(s), ...besideActions(s, linkTabs), ...boxActions(s), closeBrowser: (id: string) => withoutBrowser(s, id) });
  const sideActions = useStableCallbacks({
    show: (key: string) => s.updatePanes((p) => (p.shown === key ? p : { ...p, shown: key })),
    update: (change: (panes: Panes) => Panes) => s.updatePanes(change),
    close: s.closeSideTab,
    /** The new tab `key` a browser tab, its page made first, for the task shown now, wherever the user is by then. */
    openBrowser: (key: string) => {
      const owner = s.sideKey;
      void api.browserOpen(s.shownKey).then((id) => s.updatePanes((p) => chooseBrowser(p, key, id), owner), report);
    },
  });
  useEffect(() => {
    const offs = [
      // A reply started or ended, or a tool call started or stopped waiting: the state's read again; now too, for what
      // changed while the window read what it first shows.
      on("state:changed", () => void queryClient.invalidateQueries({ queryKey: stateKey })),
      on("worktree:changed", (worktree) => refreshWorktree(queryClient, worktree)),
      on("browser:state", (id, browser) => queryClient.setQueryData(["browser", id], browser)),
      on("panel:show", (_panel, threadId) => actions.openBesideChat(threadId, (p) => openSide(p, "terminal"))),
      on("browser:opened", (threadId, id) => actions.openBesideChat(threadId, (p) => openBrowser(p, id))),
      on("browser:closed", (id) => actions.closeBrowser(id)),
      on("chat:open", (threadId) => actions.openChat(threadId)),
      on("chat:reply", (threadId) => void replyAsSaved(threadId).catch(report)),
      on("settings:open", () => actions.openSettings()),
      on("app:command", (command, inBrowser) => actions.command(command, inBrowser)),
      listen("pointerdown", noteArea, true),
      listen("focusin", noteArea, true),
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
      listen("void:open-chat", ({ detail }) => actions.openChat(detail)),
    ];
    void queryClient.invalidateQueries({ queryKey: stateKey });
    return () => {
      for (const off of offs) off();
    };
  }, [actions]);
  return { actions, sideActions };
}

export type ShellActions = ReturnType<typeof useShellActions>["actions"];

export type SideActions = ReturnType<typeof useShellActions>["sideActions"];
