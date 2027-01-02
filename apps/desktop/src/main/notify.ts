import { app, Notification, shell } from "electron";
import { isNew, sessionsForYou } from "../shared/sessionState";
import { placeOf } from "../shared/teams";
import type { AppState, NotificationSetting, Thread } from "../shared/types";
import { replyingThreads } from "./ai";
import { showBadge } from "./badge";
import { dataFile, store } from "./data";
import { appWindow, emit, onUnseenChange, type Handlers } from "./ipc";
import type { ReplyOutcome } from "./replies";
import { loadState, onStateRead, stateChanged } from "./state";
import { finished } from "./taskLife";

/**
 * Popups (docs/design.md, Notifications): the system's, as the AI needs the user (a question, a permission, a teammate's
 * request) and as its turn ends. None for a chat in sight, its window in front. Each is taken back once there's nothing to come
 * for: answered, or its chat looked at.
 */

// Automated runs keep the window hidden and show no notifications, unless a check asks for them.
const quiet = process.argv.includes("--hidden") && !process.env.VOID_NOTIFICATIONS;

/** Settings › Notifications (notifications.json): as it's never been set, a popup as the AI needs the user, with its sound, and none as its turn ends. */
const settings = dataFile<Partial<Record<NotificationSetting, boolean>>>("notifications.json", () => ({}));
const AT_FIRST: Record<NotificationSetting, boolean> = { asks: true, finished: false, sound: true };
let on = AT_FIRST;

/** What a popup is for: a chat, or a teammate's request in it. */
type Target = { chatId: string; requestId?: string };
type Popup = Target & { kind: "asks" | "finished"; notification: Notification };
/** Those shown and not yet taken back: one let go of would be gone, its click with it. */
const popups = new Set<Popup>();

let inSight: readonly string[] = [];
/** Whether the user's looking at a chat: in sight, its window in front. */
const isInSight = (chatId: string): boolean => inSight.includes(chatId) && !!appWindow()?.isFocused();

/** One clicked with no window to show it in (closed, the app still on, on a Mac): shown once there's one again. */
let pending: Target | null = null;

const show = ({ chatId, requestId }: Target) => (requestId === undefined ? emit("chat:open", chatId) : emit("chat:review", requestId));

function goTo(target: Target): void {
  const win = appWindow();
  if (!win) {
    pending = target;
    // As its Dock icon clicked opens it (main.ts).
    return void app.emit("activate");
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  show(target);
}

function takeBack(gone: (popup: Popup) => boolean): void {
  for (const popup of popups) {
    if (!gone(popup)) continue;
    popups.delete(popup);
    popup.notification.close();
  }
}

/** The window's in front again, or shows another chat: the popups of what's in sight have nothing more to say. */
const looked = (): void => takeBack((popup) => isInSight(popup.chatId));

function popUp(kind: Popup["kind"], target: Target, title: string, body: string): void {
  if (quiet || !on[kind] || isInSight(target.chatId) || !Notification.isSupported()) return;
  // One at a time for each thing to come for: a chat's latest question in the last one's place.
  takeBack((popup) => popup.kind === kind && popup.chatId === target.chatId && popup.requestId === target.requestId);
  const notification = new Notification({ title, body, silent: !on.sound });
  const popup: Popup = { ...target, kind, notification };
  popups.add(popup);
  notification.on("click", () => {
    popups.delete(popup);
    goTo(target);
  });
  // Timed out on Windows, it's still in its notification center, to be clicked or taken back there.
  notification.on("close", ({ reason }) => reason !== "timedOut" && popups.delete(popup));
  notification.show();
  // Electron's on Linux have no sound of their own.
  if (on.sound && process.platform === "linux") shell.beep();
  const win = appWindow();
  if (kind === "asks" && process.platform === "win32" && win && !win.isFocused()) {
    win.flashFrame(true);
    win.once("focus", () => win.flashFrame(false));
  }
}

/** The AI waits on the user, in `target`: clicked, its popup opens the chat, or the very request awaiting a decision. */
export const notifyWaiting = (target: Target, title: string, what: string): void => popUp("asks", target, title, what);

/** A reply's first line, without its markdown's marks. */
function firstLine({ messages }: Thread): string {
  const said = messages.at(-1);
  const line = said?.role === "assistant" ? said.text.split("\n").map((l) => l.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^[\s#>*-]+|[*`]+/g, "").trim()).find(Boolean) : undefined;
  return line ? `Finished: ${line.slice(0, 200)}` : "Finished";
}

/**
 * A chat's turn ended: new to the user (taskLife.ts finished), its row's dot; and a popup, if it ended by itself or failed, for
 * them. Not one they stopped, one the connection cut off (it goes on), a turn an agent owed the agent over it, a background
 * agent's or a review's, nor one going on with what was sent meanwhile.
 */
export async function turnOver(chatId: string, outcome: ReplyOutcome): Promise<void> {
  await finished(chatId);
  stateChanged();
  if (!on.finished || outcome === "stopped" || outcome === "offline") return;
  const chat = await store.whole(chatId);
  if (!chat || !isNew(chat) || chat.archivedAt || chat.role === "background" || chat.reviewRun || replyingThreads().includes(chatId)) return;
  popUp("finished", { chatId }, chat.title, chat.failed ? `Interrupted: ${chat.failed.why}` : firstLine(chat));
}

/** The state read again: popups for what's been answered, seen, archived or deleted since taken back. */
function settlePopups(state: AppState): void {
  if (popups.size === 0) return;
  const asked = new Set(state.requests.map((r) => r.threadId));
  const requests = new Set(state.teammateRequests.map(placeOf));
  const fresh = new Set(state.threads.filter((t) => isNew(t) && !t.archivedAt).map((t) => t.id));
  takeBack(({ kind, chatId, requestId }) => {
    if (kind === "finished") return !fresh.has(chatId);
    return requestId === undefined ? !asked.has(chatId) : !requests.has(requestId);
  });
}

/** Settings' switches, and what's in sight; from here on, the icon's badge and the popups go by each state read. */
export async function notificationHandlers() {
  onStateRead((state) => {
    showBadge(sessionsForYou(state, isInSight));
    settlePopups(state);
  });
  // Once there's been a window: as the app starts, its page reads the state anyway.
  app.once("browser-window-created", () => onUnseenChange(() => void loadState().catch((err: unknown) => console.error("Couldn't read the state for the badge:", err))));
  app.on("browser-window-focus", looked);
  // What they'd open is in no app that hears their click.
  app.on("will-quit", () => takeBack(() => true));
  on = { ...AT_FIRST, ...(await settings.read()) };
  return {
    getNotification: (kind) => on[kind],
    setNotification: async (kind, next) => {
      on = { ...AT_FIRST, ...(await settings.change((saved) => ({ ...saved, [kind]: next }))) };
      return on[kind];
    },
    setInSight: (chats) => {
      inSight = chats;
      looked();
      // The page's there to show it (a window made again for it).
      if (pending) show(pending);
      pending = null;
    },
  } satisfies Partial<Handlers>;
}
