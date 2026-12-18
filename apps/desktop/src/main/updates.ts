import { app } from "electron";
import type { AppUpdate } from "../shared/types";
import { emit, type Handlers } from "./ipc";

const HOURLY = 60 * 60 * 1000;

let found: AppUpdate | null = null;
/** Set once the app looks for updates. */
let install = async () => {};
let lookNow = async () => {};

export const updateHandlers = {
  appUpdate: () => found,
  installUpdate: () => install(),
  // Check for updates: a look now, unless one's found already; then what's found, if anything.
  checkForUpdate: async () => {
    if (!found) await lookNow();
    return found;
  },
  appVersion: () => app.getVersion(),
} satisfies Partial<Handlers>;

/**
 * As it starts, then hourly, the packaged app looks for a newer release (GitHub's latest-mac.yml, as electron-builder.yml's publish
 * says) and downloads it, to put in as the app quits; once one's downloaded, it stops looking.
 */
export async function keepUpdated(): Promise<void> {
  if (!app.isPackaged) return;
  // Only now, as it takes a while to load. Its autoUpdater is a getter, which isn't one of the names import() finds.
  const { autoUpdater } = (await import("electron-updater")).default;
  const announce = (update: AppUpdate) => {
    found = update;
    emit("update:changed", update);
  };
  let download: Promise<unknown> | null = null;
  install = async () => {
    if (!found) return;
    // Still coming: once it's here. One that failed fails this too, and the next look downloads it again.
    if (!found.downloaded) await download;
    // Silently, and the app opens again after (Windows' installer would show itself and leave it closed; the Mac ignores both).
    autoUpdater.quitAndInstall(true, true);
  };
  autoUpdater.on("update-available", (info) => announce({ version: info.version, downloaded: false }));
  // One found ("update-available", before it resolves) starts downloading. Offline, or GitHub not answering, it rejects.
  lookNow = async () => {
    download = (await autoUpdater.checkForUpdates())?.downloadPromise ?? download;
  };
  // None found, or no answer: the next look, then.
  const look = async () => {
    await lookNow().catch(() => {});
    await download?.catch(() => {});
  };
  const hourly = setInterval(() => void look(), HOURLY);
  autoUpdater.once("update-downloaded", (info) => {
    clearInterval(hourly);
    announce({ version: info.version, downloaded: true });
  });
  await look();
}
