import { app, nativeImage, type BrowserWindow } from "electron";
import { BADGES } from "./badgeImages";
import { appWindow } from "./ipc";

/**
 * The app icon's badge: how many sessions have something for the user (shared/sessionState.ts sessionsForYou), none at 0. The
 * system's own on a Mac's Dock, and on Linux's docks that have them (Ubuntu's, KDE's; 99+ past 99, theirs to say). Windows has
 * none for an app like this one, only a small picture over its taskbar button's corner: the same red circle, 9+ past 9.
 */
let count = 0;
let drawn: BrowserWindow | null = null;

const picture = (label: string) => {
  const png = BADGES[label];
  return png === undefined ? null : nativeImage.createFromDataURL(`data:image/png;base64,${png}`);
};

function overlay(win: BrowserWindow): void {
  win.setOverlayIcon(count === 0 ? null : picture(count > 9 ? "9+" : String(count)), count === 0 ? "" : `${count} ${count === 1 ? "session needs" : "sessions need"} your attention`);
}

export function showBadge(next: number): void {
  const win = appWindow();
  if (next === count && (process.platform !== "win32" || win === drawn)) return;
  count = next;
  if (process.platform !== "win32") return void app.setBadgeCount(count);
  if (!win) return;
  // A taskbar button is there only while its window's shown, its picture gone with it.
  if (win !== drawn) win.on("show", () => overlay(win));
  drawn = win;
  overlay(win);
}
