import { Notification, type BrowserWindow } from "electron";
import { emit } from "./ipc";

// Automated runs keep the window hidden and show no notifications, unless a check asks for them.
const quiet = process.argv.includes("--hidden") && !process.env.VOID_NOTIFICATIONS;

/** A notification opens the waiting chat, or the exact request awaiting a decision. */
export function notifyWaiting(win: BrowserWindow | null, target: string | { requestId: string }, chat: string, what: string): void {
  if (quiet || !win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
  const notification = new Notification({ title: chat, body: what });
  notification.on("click", () => {
    if (win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    if (typeof target === "string") emit("chat:open", target);
    else emit("chat:review", target.requestId);
  });
  notification.show();
}
