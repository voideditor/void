import { app, autoUpdater as nativeUpdater } from "electron";
import type { AppUpdater } from "electron-updater";
import type { AppUpdate } from "../shared/types";
import { emit, type Handlers } from "./ipc";

const HOURLY = 60 * 60 * 1000;
let updates: AppUpdates | undefined;

export const updateHandlers = {
  appUpdate: () => updates?.found ?? null,
  installUpdate: () => updates?.install(),
  checkForUpdate: async () => (await updates?.check()) ?? null,
  appVersion: () => app.getVersion(),
} satisfies Partial<Handlers>;

/** With autoInstallOnAppQuit off, electron-updater's Mac download only sets up the local ZIP server.
 * Wait for Squirrel itself to select and verify the matching signed bundle before restarting. */
function stageMac(native: Electron.AutoUpdater): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      native.removeListener("update-downloaded", ready);
      native.removeListener("update-not-available", missing);
      native.removeListener("error", failed);
    };
    const ready = () => { cleanup(); resolve(); };
    const failed = (err: unknown) => { cleanup(); reject(err instanceof Error ? err : new Error(String(err))); };
    const missing = () => failed(new Error("Void couldn’t prepare the downloaded update."));
    native.once("update-downloaded", ready);
    native.once("update-not-available", missing);
    native.once("error", failed);
    try {
      native.checkForUpdates();
    } catch (err) {
      failed(err);
    }
  });
}

/** One download at a time. electron-updater shares an in-flight download even across different versions. */
export class AppUpdates {
  found: AppUpdate | null = null;
  private checking: Promise<AppUpdate | null> | null = null;
  private installing: Promise<void> | null = null;
  private quitting = false;

  constructor(private updater: AppUpdater, private native: Electron.AutoUpdater | null, private announce: (update: AppUpdate | null) => void) {
    updater.autoDownload = false;
    // Once Squirrel has staged a build it can install it on exit, even if a newer one has since shipped.
    updater.autoInstallOnAppQuit = !native;
  }

  private show(update: AppUpdate | null) {
    this.found = update;
    this.announce(update);
  }

  /** True when a new download finished. A revoked update must never be installed from the cache. */
  private async refresh(): Promise<boolean> {
    if (this.quitting) return false;
    const result = await this.updater.checkForUpdates();
    return this.download(result?.isUpdateAvailable ? result.updateInfo.version : null);
  }

  private async download(version: string | null): Promise<boolean> {
    if (this.quitting) return false;
    if (!version) {
      this.updater.autoInstallOnAppQuit = false;
      if (this.found) this.show(null);
      return false;
    }
    if (this.found?.downloaded && this.found.version === version) return false;
    this.show({ version, downloaded: false });
    this.updater.autoInstallOnAppQuit = !this.native;
    try {
      await this.updater.downloadUpdate();
    } catch (err) {
      this.updater.autoInstallOnAppQuit = false;
      this.show(null);
      throw err;
    }
    this.show({ version, downloaded: true });
    return true;
  }

  check(): Promise<AppUpdate | null> {
    if (this.installing || this.quitting) return Promise.resolve(this.found);
    this.checking ??= this.refresh().then(() => this.found).finally(() => { this.checking = null; });
    return this.checking;
  }

  install(): Promise<void> {
    if (this.installing) return this.installing;
    if (!this.found || this.quitting) return Promise.resolve();
    this.installing = this.installLatest().catch((err: unknown) => {
      this.installing = null;
      throw err;
    });
    return this.installing;
  }

  private async installLatest(): Promise<void> {
    await this.checking;
    // Check on click, and again after a replacement download. A release can land during either download.
    while (await this.refresh()) {
      if (this.quitting) return;
    }
    if (this.quitting) return;
    if (!this.found?.downloaded) throw new Error("This update is no longer available.");
    if (this.native) await stageMac(this.native);
    this.restart();
  }

  private restart() {
    // The user may have quit while the Mac was verifying the signature.
    if (this.quitting) return;
    // Windows and Linux can report a failed installer launch synchronously via "error".
    let failure: Error | undefined;
    const failed = (err: Error) => { failure = err; };
    this.updater.once("error", failed);
    try {
      this.updater.quitAndInstall(true, true);
      if (failure) throw failure;
    } finally {
      this.updater.removeListener("error", failed);
    }
  }

  /** Keep normal quit-to-update on macOS. Only use an already downloaded file, with no network wait. */
  async onQuit(): Promise<void> {
    if (this.quitting) return;
    this.quitting = true;
    if (this.installing || !this.found?.downloaded) {
      // BaseUpdater can still point to the previous installer while a replacement downloads.
      this.updater.autoInstallOnAppQuit = false;
      return;
    }
    if (!this.native) return;
    let timer: NodeJS.Timeout | undefined;
    try {
      const limit = new Promise<void>((resolve) => { timer = setTimeout(resolve, 15_000); });
      await Promise.race([stageMac(this.native), limit]);
    } catch (err) {
      console.warn("Couldn’t prepare the Mac update on quit", err);
    } finally {
      clearTimeout(timer);
    }
  }
}

export const prepareUpdateOnQuit = () => updates?.onQuit();

/** Keep checking even when a previous release is ready. A sleeping Mac can miss many hourly checks. */
export async function keepUpdated(): Promise<void> {
  if (!app.isPackaged) return;
  const { autoUpdater } = (await import("electron-updater")).default;
  updates = new AppUpdates(autoUpdater, process.platform === "darwin" ? nativeUpdater : null, (update) => emit("update:changed", update));
  const look = () => void updates?.check().catch(() => {});
  setInterval(look, HOURLY);
  look();
}
