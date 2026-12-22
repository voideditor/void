import { app, autoUpdater as nativeUpdater, dialog } from "electron";
import type { AppUpdater, ProgressInfo } from "electron-updater";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AppUpdate } from "../shared/types";
import { exec, ExecError } from "./children";
import { appWindow, emit, type Handlers } from "./ipc";
import { replyingThreads } from "./replies";
import { flushReplies } from "./replyDrafts";

const HOURLY = 60 * 60 * 1000;
/** A look at the releases taking longer is given up, for the next look to try again: no click waits on a stalled network. */
const LOOK_LIMIT = 30_000;
/** Squirrel unpacks the app (1 GB) and checks its signature: half a minute on an M1. Given up after this. */
const PREPARE_LIMIT = 5 * 60_000;
/** Quitting while it prepares one: this long for it to finish, so it goes in as the app quits. */
const QUIT_PREPARE_LIMIT = 15_000;
let updates: AppUpdates | undefined;

export const updateHandlers = {
  appUpdate: () => updates?.found ?? null,
  installUpdate: () => updates?.install(),
  checkForUpdate: async () => (await updates?.check()) ?? null,
  appVersion: () => app.getVersion(),
} satisfies Partial<Handlers>;

/** `work`, or `message` as an error once `ms` have gone by first: it's left to finish unwaited. */
function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** With autoInstallOnAppQuit off, electron-updater's Mac download only sets up the local ZIP server.
 * Wait for Squirrel itself to select and verify the matching signed bundle. Once it has, its installer waits for the app to quit. */
function stageMac(native: Electron.AutoUpdater, ms: number): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let timer: NodeJS.Timeout | undefined;
    const cleanup = () => {
      clearTimeout(timer);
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
    timer = setTimeout(() => failed(new Error("Void took too long to prepare the update.")), ms);
    try {
      native.checkForUpdates();
    } catch (err) {
      failed(err);
    }
  });
}

/** What puts a prepared update in on a Mac, as the app quits, however it quits. */
export interface Installer {
  /** Waiting for the app to quit, with an update to put in. */
  armed: () => Promise<boolean>;
  /** Taken away: nothing goes in. */
  remove: () => Promise<void>;
}

/**
 * Squirrel's installer, ShipIt: a launchd job (`<bundle id>.ShipIt`) Squirrel sets going once it has prepared an update, which
 * waits for the app to quit and then puts the update in. With the job gone, nothing goes in.
 */
function shipIt(): Installer {
  let label: Promise<string> | undefined;
  // The app's Info.plist, beside the folder its executable is in (Contents/MacOS).
  const labelOf = () => (label ??= readFile(path.join(path.dirname(process.execPath), "..", "Info.plist"), "utf8").then((plist) => {
    const id = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
    if (!id) throw new Error("The app's Info.plist has no bundle identifier.");
    return `${id}.ShipIt`;
  }));
  const launchctl = async (command: string) => exec("/bin/launchctl", [command, await labelOf()]);
  return {
    armed: () => launchctl("list").then(() => true, () => false),
    // Exit 3: no such job, nothing to take away.
    remove: () => launchctl("remove").then(() => {}, (err: unknown) => {
      if (!(err instanceof ExecError && err.code === 3)) throw err;
    }),
  };
}

interface UpdateActions {
  ask: (options: Electron.MessageBoxOptions) => Promise<number>;
  flushReplies: () => Promise<void>;
  installer: Installer;
}

async function ask(options: Electron.MessageBoxOptions): Promise<number> {
  const win = appWindow();
  const result = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
  return result.response;
}

/**
 * One download at a time. electron-updater shares an in-flight download even across different versions. A Mac prepares each
 * download as it lands (prepare), so Update restarts at once: only a release that shipped since is fetched first.
 */
export class AppUpdates {
  found: AppUpdate | null = null;
  private checking: Promise<AppUpdate | null> | null = null;
  private installing: Promise<void> | null = null;
  private prompt: Promise<boolean> | null = null;
  private confirmed = false;
  private quitting = false;
  /** The version a Mac has prepared: its installer waits for the app to quit to put it in. */
  private prepared: string | null = null;
  private preparing: Promise<void> | null = null;

  constructor(private updater: AppUpdater, private native: Electron.AutoUpdater | null, private announce: (update: AppUpdate | null) => void, private actions: UpdateActions = { ask, flushReplies, installer: shipIt() }) {
    updater.autoDownload = false;
    // Squirrel prepares a build only when asked (prepare). Once it has, it installs that build on exit, whatever ships later.
    updater.autoInstallOnAppQuit = !native;
  }

  /** Opening Void again can bring back an existing process. The network may still be coming up at login. */
  start(lifecycle: Electron.App): void {
    let retry: NodeJS.Timeout | undefined;
    const poll = () => void this.check().catch(() => {});
    const launch = () => {
      clearTimeout(retry);
      void this.check().catch(() => {
        // Several launches can share the same failed check. Retry just once before the next hourly poll.
        clearTimeout(retry);
        retry = setTimeout(poll, 60_000);
      });
    };
    lifecycle.on("activate", launch); // Mac Dock
    lifecycle.on("second-instance", launch); // Windows and Linux
    setInterval(poll, HOURLY);
    launch();
  }

  private show(update: AppUpdate | null) {
    this.found = update;
    this.announce(update);
  }

  /** True when a new download finished. A revoked update must never be installed from the cache. */
  private async refresh(): Promise<boolean> {
    if (this.quitting) return false;
    const result = await within(this.updater.checkForUpdates(), LOOK_LIMIT, "Void couldn’t reach GitHub to check for updates.");
    return this.download(result?.isUpdateAvailable ? result.updateInfo.version : null);
  }

  private async download(version: string | null): Promise<boolean> {
    if (this.quitting) return false;
    if (this.found?.downloaded && this.found.version === version) return false;
    // Withdrawn, or replaced by a newer release: what was prepared mustn't go in, even as the app quits.
    await this.withdraw();
    if (!version) {
      if (this.found) this.show(null);
      return false;
    }
    this.show({ version, downloaded: false });
    this.updater.autoInstallOnAppQuit = !this.native;
    try {
      await this.fetch(version);
      await this.prepare(version);
    } catch (err) {
      this.updater.autoInstallOnAppQuit = false;
      this.show(null);
      throw err;
    }
    this.show({ version, downloaded: true });
    return true;
  }

  /** The download, its progress told a whole percent at a time. A cached one, complete, comes at once. */
  private async fetch(version: string): Promise<void> {
    const progress = ({ percent }: ProgressInfo) => {
      const done = Math.min(99, Math.floor(percent));
      if (this.found?.version === version && !this.found.downloaded && this.found.progress !== done) this.show({ version, downloaded: false, progress: done });
    };
    this.updater.on("download-progress", progress);
    try {
      await this.updater.downloadUpdate();
    } finally {
      this.updater.removeListener("download-progress", progress);
    }
  }

  /**
   * A Mac unpacks the download and checks its signature as soon as it lands, not as Update is clicked. Not once the app's
   * quitting: what quit-to-update puts in is what was ready as it began (onQuit).
   */
  private async prepare(version: string): Promise<void> {
    if (!this.native || this.quitting) return;
    this.show({ version, downloaded: false, preparing: true });
    // Noted before it's done: given up on (too slow), Squirrel can still finish and set its installer going.
    this.prepared = version;
    this.preparing = stageMac(this.native, PREPARE_LIMIT);
    try {
      await this.preparing;
    } finally {
      this.preparing = null;
    }
  }

  /** Forgotten only once its installer's gone: a look that couldn't take it away tries again. */
  private async withdraw(): Promise<void> {
    this.updater.autoInstallOnAppQuit = false;
    if (!this.prepared) return;
    await this.actions.installer.remove();
    this.prepared = null;
  }

  check(): Promise<AppUpdate | null> {
    if (this.installing || this.prompt || this.quitting) return Promise.resolve(this.found);
    this.checking ??= this.refresh().then(() => this.found).finally(() => { this.checking = null; });
    return this.checking;
  }

  install(): Promise<void> {
    if (this.installing) return this.installing;
    if (!this.found || this.quitting) return Promise.resolve();
    this.installing = this.installLatest().catch((err: unknown) => {
      this.confirmed = false;
      this.installing = null;
      throw err;
    });
    return this.installing;
  }

  /** Keep streams moving while the dialog is open. A simultaneous Quit shares the same decision. */
  confirmUpdate(): Promise<boolean> {
    if (this.prompt) return this.prompt;
    const count = replyingThreads().length;
    if (this.confirmed || !this.found?.downloaded || !count) return Promise.resolve(true);
    this.prompt = this.actions.ask({
      type: "warning",
      message: `Interrupt ${count} active ${count === 1 ? "session" : "sessions"} and update Void?`,
      detail: `Void will save their progress, install ${this.found.version} and resume them after restarting.`,
      buttons: ["Cancel", "Interrupt and Update"],
      defaultId: 0,
      cancelId: 0,
    }).then((choice) => {
      this.confirmed = choice === 1;
      return this.confirmed;
    }).finally(() => { this.prompt = null; });
    return this.prompt;
  }

  private async installLatest(): Promise<void> {
    // A look going (a download, or a Mac preparing one) is waited for.
    await this.checking;
    // Check on click, and again after a replacement download. A release can land during either download.
    while (await this.refresh()) {
      if (this.quitting) return;
    }
    if (this.quitting) return;
    if (!this.found?.downloaded) throw new Error("This update is no longer available.");
    if (!(await this.confirmUpdate())) {
      this.installing = null;
      return;
    }
    // Prepared as it downloaded. Its installer gone since (taken away by hand), the Mac prepares it again.
    const { version } = this.found;
    if (this.native && !(await this.actions.installer.armed())) {
      await this.prepare(version);
      this.show({ version, downloaded: true });
      // A session can start during signature verification on a previously idle machine.
      if (!(await this.confirmUpdate())) {
        this.installing = null;
        return;
      }
    }
    // Native installers can close windows before Electron runs the app's before-quit handlers.
    await this.actions.flushReplies();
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

  /** Keep normal quit-to-update. Only use an already downloaded file, with no network wait. */
  async onQuit(): Promise<void> {
    if (this.quitting) return;
    this.quitting = true;
    // A Mac still preparing a download gets a moment to finish, for it to go in as the app quits.
    if (this.preparing) await within(this.preparing, QUIT_PREPARE_LIMIT, "Not prepared in time.").catch(() => {});
    if (this.installing || !this.found?.downloaded) {
      // BaseUpdater can still point to the previous installer while a replacement downloads.
      this.updater.autoInstallOnAppQuit = false;
      return;
    }
    // A Mac's prepared update goes in by itself. One whose installer was taken away is prepared again, as far as time allows.
    if (!this.native || (await this.actions.installer.armed())) return;
    try {
      await stageMac(this.native, QUIT_PREPARE_LIMIT);
    } catch (err) {
      console.warn("Couldn’t prepare the Mac update on quit", err);
    }
  }
}

export const confirmUpdateOnQuit = () => updates?.confirmUpdate() ?? Promise.resolve(true);
export const updateReady = () => updates?.found?.downloaded === true;
export const prepareUpdateOnQuit = () => updates?.onQuit();

/** Keep checking even when a previous release is ready. A sleeping Mac can miss many hourly checks. */
export async function keepUpdated(): Promise<void> {
  if (!app.isPackaged) return;
  const { autoUpdater } = (await import("electron-updater")).default;
  updates = new AppUpdates(autoUpdater, process.platform === "darwin" ? nativeUpdater : null, (update) => emit("update:changed", update));
  updates.start(app);
}
