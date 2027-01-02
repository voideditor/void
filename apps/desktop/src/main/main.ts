import { app, BrowserWindow, Menu, protocol, shell, webContents, type MenuItemConstructorOptions } from "electron";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { WIDGET_SCHEME } from "../shared/widget";
import { firstRun, registerAccount, registerSetup } from "./account";
import { afterRestart, agentTurnEnded, backgroundLog, stopBackground } from "./agent/agents";
import { goOnWaiting } from "./agent/checks";
import { terminalRan } from "./agent/reports";
import { liveReply, onReplyEnded, registerAiIpc, replyingThreads, type ReplyOutcome } from "./ai";
import { flushAnalytics, newInstall, registerAnalytics, track } from "./analytics";
import { appearance, windowBackground } from "./appearance";
import { forgetBackgroundWorktrees } from "./backgroundWorktrees";
import { billingHandlers } from "./billing";
import { carryOldBots } from "./oldBots";
import { followTeamBots } from "./prBotLife";
import { browserHandlers, unpinch } from "./browser";
import { filesScheme } from "./browserFiles";
import { caffeinateHandlers, keepAwake } from "./caffeinate";
import { forget } from "./checkpoints";
import { exec, startReaper, stopChildren } from "./children";
import { bundledCodexRuns } from "./cli-agents/codex-account";
import { registerCloud } from "./cloud";
import { commitCreditHandlers } from "./commitCredit";
import { composerDraftHandlers } from "./composerDrafts";
import { memoryHandlers } from "./memories";
import { skillHandlers } from "./skills";
import { openStore, store } from "./data";
import { cameToFront, notificationHandlers, turnOver } from "./notify";
import { oneCopy } from "./oneCopy";
import { blockPageMicrophone, dictationHandlers, dictationWindow } from "./dictation";
import { editorHandlers } from "./editors";
import { createWorktree } from "./git";
import { freezeHandlers, watchFreezes } from "./freezes";
import { forgetPullRequests, gitHubHandlers } from "./github";
import { appWindow, emit, serve, type Handlers } from "./ipc";
import { liftFromClosed, linkTabs } from "./linkTabs";
import { pickAttachments, registerAttachmentLinks } from "./pickAttachments";
import { previewHandlers } from "./previews";
import { askReview, prBotHandlers, prReviewEnded, startPrBots } from "./prBotRuns";
import { lookSoon, startPrWatch } from "./prWatch";
import { archiveIfAsked } from "./selfArchive";
import { flushReplies, recoverReplies } from "./replyDrafts";
import { holdReplies, resumableOnQuit, stopRepliesOnQuit } from "./replies";
import { goOnOnceOnline } from "./backOnline";
import { rememberCutOff, resumeCutOff, takeCutOff, waitForModels } from "./resumeAfterQuit";
import { ensureNoProject, projectHandlers, projectWorktreeStatus } from "./projects";
import { dropOldDefaults } from "./repoReviewers";
import { reviewHandlers } from "./reviews";
import { stopLeftovers } from "./runaway";
import { saveImage } from "./saveImage";
import { handleShortcuts } from "./shortcuts";
import { liveProject, stateChanged } from "./state";
import { clearStatusCache } from "./status";
import { stopSessions } from "./stopSessions";
import { onTasksChange, run, stopAllTasks, stopWork, workLog } from "./tasks";
import { closeTerminals, onCommandRan, smokeShell, terminalHandlers } from "./terminal";
import { finished, seenByTab, turnEnded } from "./taskLife";
import { labelHandlers } from "./labels";
import { sentHandlers } from "./sentFate";
import { sessionHandlers } from "./sessionMoves";
import { startWaiting, threadHandlers } from "./threads";
import { editMenu, textMenu } from "./textMenu";
import { startTriggers } from "./triggers";
import { queueHandlers } from "./queues";
import { editHandlers } from "./edits";
import { searchHandlers } from "./chatSearch";
import { sendLeftOver } from "./steering";
import { disarmUpdatesOnQuit, keepUpdated, prepareUpdateOnQuit, updateHandlers, updateReady } from "./updates";
import { chatImageScheme, serveChatImages } from "./chatImages";
import { serveWidgets, widgetScheme } from "./widget";

// Before anything's started: what stops whatever the app starts if it's killed outright.
startReaper();
// --smoke-test: load hidden, check the UI rendered and things run, save a screenshot, quit. --hidden: for the checks.
const smokeTest = process.argv.includes("--smoke-test");
const hidden = smokeTest || process.argv.includes("--hidden");
// Only open Settings. A website cannot select a team, authorize payment or receive credentials.
const billingScheme = "void-desktop";
const billingLink = `${billingScheme}://billing`;
let pendingBilling = process.argv.includes(billingLink);
let drawn = false;
let settingsReady = false;
function openBillingSettings() {
  pendingBilling = true;
  // macOS may deliver open-url before app readiness. Startup creates the first window.
  if (!drawn) return;
  const win = appWindow();
  if (!win) {
    // After the last window closes, a link can arrive without activate.
    if (process.platform === "darwin") createWindow();
    return;
  }
  if (!hidden) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
  // What the window drew first might be the loading or sign-in screen.
  if (!settingsReady) return;
  pendingBilling = false;
  emit("settings:billing");
}
app.on("open-url", (event, url) => {
  if (url !== billingLink) return;
  event.preventDefault();
  openBillingSettings();
});
if (hidden) quitWithParent();
// The app's own schemes, all at once (Electron takes them once, before it's ready): agents' visuals, browser tabs' files, and chats' pictures.
protocol.registerSchemesAsPrivileged([widgetScheme, filesScheme, chatImageScheme]);
if (process.platform === "darwin") app.on("session-created", blockPageMicrophone);
openStore();
watchFreezes();

/**
 * Hidden (the checks), the app goes once what started it has, however it went: a check killed outright (a timeout's SIGKILL)
 * can't close it, and Playwright starts it in a process group of its own, so nothing else would, and it'd stay on unseen.
 * Quit as ever, or at once if that hangs.
 */
function quitWithParent(): void {
  const parent = process.ppid;
  if (parent <= 1) return;
  const watching = setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch (err) {
      // There, but not ours to signal: still on.
      if (err instanceof Error && "code" in err && err.code === "EPERM") return;
      clearInterval(watching);
      app.quit();
      setTimeout(() => app.exit(0), 3000);
    }
  }, 500);
}

/**
 * Use the display name from electron-builder.yml for the app menu and About panel.
 * Electron uses its internal name, Void Desktop, to keep its Keychain entry separate from the original editor.
 */
const NAME = "Void";

/** A chat's reply ended: said in its row, and what waited for its end goes. */
function replyEnded(threadId: string, outcome: ReplyOutcome): void {
  const forUser = finished(threadId).finally(stateChanged);
  void archiveIfAsked(threadId, outcome).then((archived) => archived && stateChanged(), (err: unknown) => console.error("A session couldn't archive itself:", err));
  // It may have opened a pull request, or pushed to one.
  lookSoon();
  void prReviewEnded(threadId).catch((err: unknown) => console.error("A PR review failed:", err));
  // A task's chat may have opened or merged a pull request; its task's chats all done, one merged, it goes on past it (taskLife.ts).
  void turnEnded(threadId, replyingThreads()).then(stateChanged, () => {});
  // The agents' reports held for it as it replied, and its own to its parent, if it has one (agent/reports.ts, agent/agents.ts).
  const reported = agentTurnEnded(threadId, outcome).catch((err: unknown) => console.error("An agent's report failed:", err));
  // Its popup once those are in: one that goes on with them isn't done.
  void Promise.all([forUser, reported]).then(([is]) => (is ? turnOver(threadId, outcome) : undefined)).catch((err: unknown) => console.error("Couldn't say a turn ended:", err));
  // Cut off by a lost connection: it goes on once that's back.
  if (outcome === "offline") goOnOnceOnline(store);
}

/** Every call the page makes, by name (shared/types.ts Api). */
async function handlers(analytics: Awaited<ReturnType<typeof registerAnalytics>>): Promise<Handlers> {
  const recovered = await recoverReplies(store);
  // Once each: every chat linked to its session first, as what's read of sessions from here on goes by those links; then each
  // tab seen as its session was, which goes by them too. One that fails is tried again at the next start. Then, each start, no
  // open chat left under a closed one.
  await linkTabs(store).then(seenByTab).then(() => liftFromClosed(store)).catch((err: unknown) => console.error("Couldn't link each chat to its session:", err));
  // The chats the last quit (or crash) cut off: they go on by themselves once the window's drawn (resumeAfterQuit.ts).
  const cutOff = await takeCutOff(store, recovered).catch((err: unknown) => {
    console.error("Couldn't read the chats the last quit cut off:", err);
    return new Set<string>();
  });
  await carryOldBots().catch((err: unknown) => console.error("Couldn't make the bots and repeating sessions from before sessions with triggers:", err));
  startTriggers(startWaiting);
  // As a reply starts or ends, the user's asked something or answers, or a background agent starts or ends: the page told,
  // and the computer kept awake for it or let sleep (caffeinate.ts).
  const changed = () => {
    stateChanged();
    keepAwake();
  };
  const ai = await registerAiIpc(store, changed);
  // Its background agents' chats known, and turns a quit cut off told of (agent/agents.ts), before any reply starts.
  await afterRestart(store, cutOff).catch((err: unknown) => console.error("Agents cut off by the last quit couldn't be told of:", err));
  // Those whose model isn't there, saying they wait for it as the window's made, never holding it up (resumeAfterQuit.ts).
  void waitForModels(store).catch((err: unknown) => console.error("Couldn't say which chats wait for their model:", err));
  onReplyEnded(replyEnded);
  startPrBots();
  startPrWatch(askReview);
  followTeamBots();
  void sendLeftOver().catch((err: unknown) => console.error("Couldn't send what waited to be steered in:", err));
  onTasksChange(changed);
  // A chat deleted: its checkpoints' refs too (checkpoints.ts), from its worktree's repository, or its project's once that's gone.
  store.onDelete((thread) => void liveProject(thread.projectId).catch(() => null).then((project) => forget(thread.id, [thread.worktreePath, project?.path])));
  // A chat deleted: a background agent's own worktree too (backgroundWorktrees.ts).
  store.onDelete((thread) => void liveProject(thread.projectId).catch(() => null).then((project) => forgetBackgroundWorktrees(thread, project?.path)));
  // What a command run from a chat's reply printed, for that chat's agent (agent/reports.ts).
  onCommandRan(terminalRan);
  return {
    ...ai,
    // A task's shared with its pull request and whether it's merged: as last read will do, not every worktree read afresh.
    ...registerCloud({ replying: replyingThreads, liveReply, status: (projectId) => projectWorktreeStatus(projectId, []) }),
    ...billingHandlers,
    ...memoryHandlers,
    ...skillHandlers,
    ...dictationHandlers,
    ...terminalHandlers,
    ...(await browserHandlers(store.dir)),
    ...previewHandlers,
    ...editorHandlers,
    ...freezeHandlers,
    ...updateHandlers,
    ...analytics,
    ...(await appearance(store.dir)),
    // After the theme's applied: the first run's Welcome screen asks for the dark one until it's done.
    ...(await registerSetup(store.dir, { stop: stopSessions, allow: () => holdReplies(false) })),
    ...projectHandlers,
    ...threadHandlers,
    ...sessionHandlers,
    ...sentHandlers,
    ...queueHandlers,
    ...labelHandlers,
    ...editHandlers,
    ...searchHandlers,
    ...gitHubHandlers,
    ...commitCreditHandlers,
    ...reviewHandlers,
    ...prBotHandlers,
    ...(await caffeinateHandlers()),
    ...(await notificationHandlers()),
    pickAttachments, saveImage,
    // What's in each input box and not sent, kept across restarts (composerDrafts.ts).
    ...composerDraftHandlers(store),
    // A chat's background agents and commands, for their tabs (docs/design.md, A run): what they've done, and the user's Stop.
    taskLog: async (threadId, id) => workLog(threadId, id) ?? (await backgroundLog(store, threadId, id)),
    stopTask: async (threadId, id) => {
      if (!(await stopBackground(store, threadId, id))) await stopWork(threadId, id);
    },
    openExternal: async (url) => {
      if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
    },
    settingsReady: (ready) => {
      settingsReady = ready;
      if (ready && pendingBilling) openBillingSettings();
    },
    // The page has drawn what it first shows (main.tsx): the window shows, and the chats the last quit cut off go on in it, those
    // waiting for the connection, or for their own model, once it's back.
    windowDrawn: () => {
      const win = appWindow();
      if (win && !hidden && !win.isVisible()) win.show();
      drawn = true;
      if (pendingBilling) openBillingSettings();
      void resumeCutOff(store).finally(() => goOnOnceOnline(store));
      void goOnWaiting().catch((err: unknown) => console.error("Couldn't go on waiting for CI:", err));
    },
  };
}

/**
 * Electron's default menus (Edit's Undo and Redo the app's own: textMenu.ts), with Settings… (⌘,) where the platform keeps it,
 * Close Window on ⇧⌘W (⌘W closes a tab), and an Actual Size (⌘0) that undoes a pinch in the browser pane too, as Chrome's does.
 */
function setMenu(): void {
  const settings: MenuItemConstructorOptions = { id: "settings", label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => emit("settings:open") };
  const separator = { type: "separator" } as const;
  const closeWindow: MenuItemConstructorOptions = { role: "close", accelerator: "CmdOrCtrl+Shift+W" };
  // Electron's View menu, its Actual Size as its resetZoom (the page with the focus at 100%) and the browser pane's page unpinched.
  const actualSize: MenuItemConstructorOptions = {
    id: "actual-size",
    label: "Actual Size",
    accelerator: "CmdOrCtrl+0",
    click: () => {
      webContents.getFocusedWebContents()?.setZoomLevel(0);
      unpinch();
    },
  };
  // Hidden in the packaged app, where only the browser pane's pages have them (createWindow): its shortcut still works there.
  const devTools: MenuItemConstructorOptions = { role: "toggleDevTools", visible: !app.isPackaged };
  const viewMenu: MenuItemConstructorOptions = {
    label: "View",
    submenu: [{ role: "reload" }, { role: "forceReload" }, devTools, separator, actualSize, { role: "zoomIn" }, { role: "zoomOut" }, separator, { role: "togglefullscreen" }],
  };
  const appMenu: MenuItemConstructorOptions = {
    label: NAME,
    submenu: [
      { role: "about", label: `About ${NAME}` }, separator, settings, separator, { role: "services" }, separator,
      { role: "hide", label: `Hide ${NAME}` }, { role: "hideOthers" }, { role: "unhide" }, separator, { role: "quit", label: `Quit ${NAME}` },
    ],
  };
  const template: MenuItemConstructorOptions[] =
    process.platform === "darwin"
      ? [appMenu, { label: "File", submenu: [closeWindow] }, editMenu(), viewMenu, { role: "windowMenu" }]
      : [{ label: "File", submenu: [settings, separator, { role: "quit" }] }, editMenu(), viewMenu, { label: "Window", submenu: [{ role: "minimize" }, closeWindow] }];
  app.setAboutPanelOptions({ applicationName: NAME });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

/** Links open in the user's browser; the window never navigates away (the browser pane's pages are views of their own). */
const openOutside = (url: string) => {
  if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
};

function createWindow(): BrowserWindow {
  drawn = false;
  settingsReady = false;
  const win = new BrowserWindow({
    width: 1200,
    height: 780,
    minWidth: 760,
    minHeight: 480,
    title: "Void",
    show: false,
    // A click while another app's in front acts at once, rather than only bringing the window forward.
    acceptFirstMouse: true,
    // The checks' window (hidden) as large as they make it, whatever the screen: a CI Mac's is smaller than the sizes they set.
    enableLargerThanScreen: hidden,
    backgroundColor: windowBackground(),
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 14 } } : {}),
    // Developer tools open on the app's own page only when it's run from source. The checks (--mock-ai) open a project's board
    // where its page would be with VOID_PROJECT_PAGE=board (e2e/run.js): the page View on board opens, as they were written for.
    webPreferences: { preload: path.join(__dirname, "..", "preload", "preload.js"), contextIsolation: true, sandbox: true, nodeIntegration: false, devTools: !app.isPackaged, backgroundThrottling: !hidden, additionalArguments: [...dictationWindow.args(), ...(process.argv.includes("--mock-ai") && process.env.VOID_PROJECT_PAGE === "board" ? ["--void-project-page=board"] : [])] },
  });
  // Closing the last window quits on Windows and Linux. With an update ready and replies going, it's kept open for the app's own
  // quit (prepareQuit), which asks nothing (Mathew's call, Jan 1) and keeps what they were doing to go on once it's back.
  if (process.platform !== "darwin") win.on("close", (event) => {
    if (quitNow || !updateReady() || !replyingThreads().length) return;
    event.preventDefault();
    if (!quitting) setImmediate(() => app.quit());
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event) => {
    event.preventDefault();
    openOutside(event.url);
  });
  // An agent's visual (a frame) goes nowhere but its own page (widget.ts).
  win.webContents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && !event.url.startsWith(`${WIDGET_SCHEME}:`)) event.preventDefault();
  });
  // A press on a bar's empty room drags the window and never reaches the page (the window's drag area keeps it), so the
  // page is told: what's typed in is left, as a press anywhere else leaves it (will-move: as it's pressed, moved or not).
  win.on("will-move", () => emit("window:drag-pressed"));
  // Where the user is: a chat left with the window (renderer/newMark.ts) has what comes meanwhile under a New line.
  win.on("focus", () => cameToFront(win)).on("blur", () => emit("window:focus", false));
  // Said again as the page loads: it may be reloaded there.
  const full = () => emit("window:full-screen", win.isFullScreen());
  win.on("enter-full-screen", full).on("leave-full-screen", full);
  win.webContents.on("did-finish-load", full);
  handleShortcuts(win.webContents, false);
  textMenu(win.webContents, true);
  registerAttachmentLinks(win);
  dictationWindow.watch(win);
  void win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  if (smokeTest) win.webContents.once("did-finish-load", () => void runSmokeTest(win));
  // Shown once the page says it's drawn (windowDrawn); should it not, a while after it's loaded (not ready-to-show, which waits for a frame too).
  else if (!hidden) win.webContents.once("did-finish-load", () => setTimeout(() => !win.isDestroyed() && !win.isVisible() && win.show(), 6000));
  return win;
}

/** The smoke test's checks of what the app runs here: the terminal's shell, a command, a worktree made of a repository, and Codex. */
async function smokeRuns(): Promise<void> {
  const scratch = mkdtempSync(path.join(tmpdir(), "void-smoke-"));
  try {
    await smokeShell(scratch);
    const { exitCode, output } = await run("echo void-smoke", scratch, 30_000, new AbortController().signal);
    if (exitCode !== 0 || !output.includes("void-smoke")) throw new Error(`a command didn't run (${exitCode}): ${output.trim()}`);
    const repo = path.join(scratch, "repo");
    mkdirSync(repo);
    writeFileSync(path.join(repo, "README.md"), "# smoke\n");
    const identity = ["-c", "user.name=Void", "-c", "user.email=smoke@example.com"];
    for (const args of [["init", "-q", "-b", "main"], ["add", "."], [...identity, "commit", "-q", "-m", "smoke"]]) await exec("git", args, { cwd: repo });
    const made = await createWorktree(repo, "smoke", { path: path.join(scratch, "worktrees"), custom: false });
    if (!existsSync(path.join(made.path, "README.md"))) throw new Error(`the new worktree (${made.path}) has no README.md`);
    await bundledCodexRuns();
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true });
    } catch {
      // git's read-only object files, on Windows: left in the temp folder.
    }
  }
}

async function runSmokeTest(win: BrowserWindow): Promise<void> {
  try {
    const rendered: unknown = await win.webContents.executeJavaScript(`new Promise((resolve) => {
      const start = Date.now();
      (function check() {
        if (document.querySelector(".sidebar, .welcome") && typeof window.api?.getState === "function") resolve(true);
        else if (Date.now() - start > 5000) resolve(false);
        else setTimeout(check, 50);
      })();
    })`);
    if (rendered !== true) throw new Error("neither the sidebar nor the Welcome screen rendered");
    await smokeRuns();
    const image = await win.webContents.capturePage();
    if (image.isEmpty()) throw new Error("captured an empty page");
    const out = path.join(tmpdir(), "void-smoke.png");
    writeFileSync(out, image.toPNG());
    console.log(`smoke test passed; screenshot: ${out}`);
    app.exit(0);
  } catch (err) {
    console.error(`smoke test failed: ${err instanceof Error ? err.message : String(err)}`);
    app.exit(1);
  }
}

// One copy of the app to a data folder (oneCopy.ts); the checks, hidden, each with a folder of its own, take no lock.
oneCopy(hidden, (argv) => {
  if (argv.includes(billingLink)) return openBillingSettings();
  const win = appWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});
// So Windows shows its notifications as the app's (its id: not the Void editor's, Void.Editor).
if (process.platform === "win32") app.setAppUserModelId("com.void.desktop");
// A site's browser tabs share a process (Chromium's process per site), as a site's pages are kept apart from other sites'
// still: previews are all localhost's, and each had a renderer of its own, 80 MB or more (e2e/load.js: 28 previews took
// 2.4 GB, 325 MB in one). The app's own page is a site of its own.
app.commandLine.appendSwitch("process-per-site");
// Back from elsewhere: a worktree may have been edited there, a pull request merged.
app.on("browser-window-focus", () => {
  clearStatusCache();
  forgetPullRequests();
});

void app.whenReady().then(async () => {
  // Let the download run alongside account setup and the first window's load.
  if (!hidden) void keepUpdated();
  // The NSIS installer registers file associations only.
  if (process.platform === "win32" && app.isPackaged && !hidden) app.setAsDefaultProtocolClient(billingScheme);
  // Run from source, the Dock would show Electron's icon.
  if (!app.isPackaged) app.dock?.setIcon(path.join(__dirname, "..", "..", "build", "icon.png"));
  // First, so app_opened is the run's first event, and the account's if one's signed in.
  const analytics = await registerAnalytics(store.dir);
  await registerAccount(store.dir);
  track("app_opened", { first_open: newInstall() && (await firstRun(store.dir)) });
  serveWidgets();
  serveChatImages((id) => store.whole(id));
  // No project, a project as any other, there before the window asks for any.
  await ensureNoProject().catch((err: unknown) => console.error("couldn't make No project:", err));
  // Earlier versions' default PR reviewers, still as they made them: gone (a new project starts with none).
  await dropOldDefaults().catch((err: unknown) => console.error("couldn't drop the old default PR bots:", err));
  serve(await handlers(analytics), store);
  setMenu();
  createWindow();
  app.on("activate", () => { if (!appWindow()) createWindow(); });
});

// What the app started ends with it (children.ts): its terminals' shells first, waited for (node-pty's last calls must come
// while it can take them), and usage data still to send; killed outright, the reaper stops the rest.
let quitting = false;
let quitNow = false;
async function prepareQuit(): Promise<void> {
  // An update withdrawn that can't be taken back calls the quit off, the user told: it would go in as the app quits (updates.ts).
  if (!(await disarmUpdatesOnQuit())) {
    quitting = false;
    return;
  }
  // The chats this quit cuts off that go on by themselves as the app next starts (resumeAfterQuit.ts).
  const cutOff = resumableOnQuit();
  stopRepliesOnQuit();
  stopAllTasks();
  await Promise.allSettled([closeTerminals(), flushAnalytics(), prepareUpdateOnQuit()]);
  await flushReplies().catch((err: unknown) => console.error("Couldn’t save replies on quit:", err));
  await rememberCutOff(store, cutOff).catch((err: unknown) => console.error("Couldn’t note the chats to resume:", err));
  quitNow = true;
  // On a later turn: within the quit being put off, quitting again would be undone with it.
  setImmediate(() => app.quit());
}
app.on("before-quit", (event) => {
  if (quitNow) return;
  event.preventDefault();
  if (quitting) return;
  quitting = true;
  void prepareQuit().catch((err: unknown) => {
    quitting = false;
    console.error("Couldn’t prepare to quit:", err);
  });
});
// What's left of commands whose first process ended (runaway.ts) too: stopChildren no longer reaches them.
const stopEverything = () => {
  stopLeftovers();
  stopChildren();
};
app.on("will-quit", stopEverything);
process.on("exit", stopEverything);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => app.quit());
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
