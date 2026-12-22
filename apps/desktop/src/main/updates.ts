import { app, autoUpdater as nativeUpdater, dialog } from "electron";
import type { AppUpdater, ProgressInfo } from "electron-updater";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { AppUpdate } from "../shared/types";
import { exec, ExecError } from "./children";
import { appWindow, emit, type Handlers } from "./ipc";
import { replyingThreads } from "./replies";
import { flushReplies } from "./replyDrafts";

const HOURLY = 60 * 60 * 1000;
/** A look at the releases taking longer is given up, for the next look to try again. */
const LOOK_LIMIT = 30_000;
/** Update clicked: GitHub's asked whether what's ready was withdrawn, for this long at most. */
const CLICK_LOOK_LIMIT = 3000;

/** Whether release `a` is newer than `b` ("0.2.53" than "0.2.52"): numbers part by part. */
function isNewer(a: string, b: string): boolean {
  const parts = (v: string) => v.split(/[.+-]/).map((part) => Number.parseInt(part, 10));
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i] ?? 0;
    const q = y[i] ?? 0;
    if (Number.isNaN(p) || Number.isNaN(q)) return false;
    if (p !== q) return p > q;
  }
  return false;
}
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

/** Squirrel taking longer than it may to prepare one: given up on, it may still answer (AppUpdates.squirrelPrepared). */
const TOO_SLOW = "Void took too long to prepare the update.";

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
    timer = setTimeout(() => failed(new Error(TOO_SLOW)), ms);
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
  /** The same, at once, as the app goes (will-quit): nothing's waited on then. */
  removeNow: () => void;
}

/** launchctl's exit for a job it doesn't have: nothing to take away. */
const NO_SUCH_JOB = 3;

/**
 * Squirrel's installer, ShipIt: a launchd job (`<bundle id>.ShipIt`) Squirrel sets going once it has prepared an update, which
 * waits for the app to quit and then puts the update in. With the job gone, nothing goes in.
 */
function shipIt(): Installer {
  let label: string | undefined;
  // The app's Info.plist, beside the folder its executable is in (Contents/MacOS).
  const labelOf = () => {
    if (label) return label;
    const plist = readFileSync(path.join(path.dirname(process.execPath), "..", "Info.plist"), "utf8");
    const id = /<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plist)?.[1];
    if (!id) throw new Error("The app's Info.plist has no bundle identifier.");
    return (label = `${id}.ShipIt`);
  };
  const launchctl = async (command: string) => exec("/bin/launchctl", [command, labelOf()]);
  return {
    armed: () => launchctl("list").then(() => true, () => false),
    remove: () => launchctl("remove").then(() => {}, (err: unknown) => {
      if (!(err instanceof ExecError && err.code === NO_SUCH_JOB)) throw err;
    }),
    removeNow: () => {
      try {
        execFileSync("/bin/launchctl", ["remove", labelOf()], { timeout: 2000, stdio: "ignore" });
      } catch (err) {
        if (!(err instanceof Error && "status" in err && err.status === NO_SUCH_JOB)) console.error("Couldn’t take back an update that’s no longer wanted:", err);
      }
    },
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
  /** Quitting (disarm's let it go ahead): nothing new starts. */
  private quitting = false;
  private quitStarted = false;
  // A Mac's side (Squirrel's): the version that may go in; the one being prepared, till Squirrel answers, however late (one
  // at a time); and the one its installer waits with, to put in as the app quits, however it quits.
  private wanted: string | null = null;
  private staging: string | null = null;
  private prepared: string | null = null;
  /** How many Squirrel has prepared: one prepared as its installer's taken away is taken away again (takeBack). */
  private arms = 0;
  private preparing: Promise<void> | null = null;
  private removing: Promise<void> | null = null;

  constructor(private updater: AppUpdater, private native: Electron.AutoUpdater | null, private announce: (update: AppUpdate | null) => void, private actions: UpdateActions = { ask, flushReplies, installer: shipIt() }) {
    updater.autoDownload = false;
    // Squirrel prepares a build only when asked (stage). Once it has, it installs that build on exit, whatever ships later.
    updater.autoInstallOnAppQuit = !native;
    native?.on("update-downloaded", () => this.squirrelPrepared());
    // Done with it, prepared or not.
    native?.on("update-not-available", () => { this.staging = null; });
    native?.on("error", () => { this.staging = null; });
  }

  /** Squirrel's answer, however late (to one given up on, too slow): kept while it's wanted, taken back if not. */
  private squirrelPrepared(): void {
    const version = this.staging;
    this.staging = null;
    this.prepared = version;
    this.arms++;
    if (version === null || version !== this.wanted) {
      void this.takeBack().catch((err: unknown) => console.error("Couldn’t take back an update that’s no longer wanted:", err));
    } else if (!this.preparing && !this.found && !this.quitting) {
      // Given up on as too slow, then done after all: ready.
      this.show({ version, downloaded: true });
    }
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
    // Update clicked: what's ready goes in as it is, whatever a look under way finds (the next launch looks again).
    if (this.quitting || this.installing) return false;
    if (this.found?.downloaded && this.found.version === version) return false;
    // Withdrawn, or replaced by a newer release: not ready from now (a quit meanwhile prepares nothing), then what was
    // prepared taken back, so it can't go in as the app quits.
    if (version) this.show({ version, downloaded: false });
    else if (this.found) this.show(null);
    try {
      // The one wanted again (its download or preparing failed): what Squirrel has of it, prepared or still preparing, kept.
      if (version === null || version !== this.wanted) await this.withdraw();
      if (!version) return false;
      this.updater.autoInstallOnAppQuit = !this.native;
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
    await this.stage(this.native, version, PREPARE_LIMIT);
  }

  /** Squirrel prepares `version`: one at a time, none while a build's taken back. Its installer then waits for the app to quit. */
  private async stage(native: Electron.AutoUpdater, version: string, ms: number): Promise<void> {
    await this.removing;
    if (this.staging) throw new Error("Void is still preparing an earlier update.");
    this.show({ version, downloaded: false, preparing: true });
    this.wanted = version;
    this.staging = version;
    this.preparing = stageMac(native, ms);
    try {
      await this.preparing;
    } catch (err) {
      // Given up on as too slow, Squirrel's still at it: its answer, however late, is squirrelPrepared's.
      if (!(err instanceof Error && err.message === TOO_SLOW)) this.staging = null;
      throw err;
    } finally {
      this.preparing = null;
    }
  }

  /** Nothing prepared may go in from now: what is, taken back. */
  private async withdraw(): Promise<void> {
    this.updater.autoInstallOnAppQuit = false;
    this.wanted = null;
    if (this.prepared !== null || this.removing) await this.takeBack();
  }

  /**
   * Squirrel's installer taken away, so what it holds can't go in; again if Squirrel prepared one meanwhile (a late answer:
   * nothing that's wanted is prepared while this goes on). Failing, it's tried again by the next look, and as the app quits.
   */
  private takeBack(): Promise<void> {
    this.removing ??= (async () => {
      let seen: number;
      do {
        seen = this.arms;
        await this.actions.installer.remove();
      } while (seen !== this.arms);
      this.prepared = null;
    })().finally(() => { this.removing = null; });
    return this.removing;
  }

  /** Something prepared that mustn't go in, or being taken back. */
  private unwanted(): boolean {
    return this.removing !== null || (this.prepared !== null && this.prepared !== this.wanted);
  }

  /** A preparation given up on (too slow) whose release isn't wanted any more: Squirrel's late answer could still arm its installer. */
  private lateUnwanted(): boolean {
    return this.staging !== null && this.staging !== this.wanted && !this.preparing;
  }

  /** Till Squirrel answers what it's preparing, however late; `ms` at most. */
  private squirrelAnswered(native: Electron.AutoUpdater, ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        native.removeListener("update-downloaded", done);
        native.removeListener("update-not-available", done);
        native.removeListener("error", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      native.once("update-downloaded", done);
      native.once("update-not-available", done);
      native.once("error", done);
    });
  }

  /**
   * As a quit's confirmed, before its replies stop: nothing that mustn't go in is left with Squirrel's installer. A preparation
   * given up on whose release went is waited for (its answer could arm the installer), then what's unwanted taken back, again if
   * that fails. Still there, the user's told and the quit's called off (false): another tries again, nothing stopped meanwhile.
   */
  async disarm(): Promise<boolean> {
    if (this.quitting) return true;
    if (this.native) {
      if (this.lateUnwanted()) await this.squirrelAnswered(this.native, QUIT_PREPARE_LIMIT);
      try {
        // Squirrel still at it, unanswered: it could arm the installer as the app goes, past calling the quit off.
        if (this.lateUnwanted()) throw new Error("Squirrel is still preparing an update that was withdrawn.");
        if (this.unwanted()) await this.takeBack().catch(() => this.takeBack());
      } catch (err) {
        console.error("Couldn’t take back an update that’s no longer wanted:", err);
        await this.actions.ask({
          type: "error",
          message: "Void couldn’t cancel an update that was withdrawn",
          detail: "Quitting now could install it. Try quitting again in a moment.",
          buttons: ["OK"],
        }).catch(() => 0);
        return false;
      }
    }
    // The quit goes ahead: nothing new's looked for, downloaded or prepared from here, so nothing unwanted comes before it's gone.
    this.quitting = true;
    return true;
  }

  /** As the app goes (will-quit): one prepared, or being prepared, that mustn't go in, taken back at once. */
  disarmNow(): void {
    if (this.native && (this.unwanted() || this.lateUnwanted())) this.actions.installer.removeNow();
  }

  check(): Promise<AppUpdate | null> {
    if (this.installing || this.prompt || this.quitting) return Promise.resolve(this.found);
    this.checking ??= this.refresh().then(() => this.found).finally(() => { this.checking = null; });
    return this.checking;
  }

  /** Only what's ready (Update's offered only then): a click never waits on a download, or on a Mac preparing one. */
  install(): Promise<void> {
    if (this.installing) return this.installing;
    if (!this.found?.downloaded || this.quitting) return Promise.resolve();
    this.installing = this.installReady(this.found.version).catch((err: unknown) => {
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

  /**
   * What's ready, put in at once (the user's call, Dec 22: "the long loading is really bad and unacceptable"). GitHub's asked
   * first, a moment at most, only whether it's been withdrawn since the last look; not answering, that look's word stands, as
   * quitting's does. A newer release is fetched after the restart. What's taken back meanwhile is looked for again behind it.
   */
  private async installReady(version: string): Promise<void> {
    const latest = await within(this.updater.checkForUpdates(), CLICK_LOOK_LIMIT, "No answer in time.").then(
      (result) => (result?.isUpdateAvailable ? result.updateInfo.version : null),
      () => version,
    );
    if (this.quitting) return;
    if (latest !== version && (latest === null || !isNewer(latest, version))) {
      // Withdrawn since: taken back at once, before a quit could put it in; the release that's latest now, fetched behind.
      this.installing = null;
      this.show(latest ? { version: latest, downloaded: false } : null);
      await this.withdraw();
      if (latest) void this.check().catch(() => {});
      throw new Error("This update is no longer available.");
    }
    if (!(await this.confirmUpdate())) {
      this.installing = null;
      return;
    }
    // Prepared as it downloaded. Its installer gone since (taken away by hand), it's prepared again behind the scenes, offered
    // once it's ready: never a wait on a click.
    if (this.native && (this.prepared !== version || this.unwanted() || !(await this.actions.installer.armed()))) {
      this.installing = null;
      this.show({ version, downloaded: false, preparing: true });
      void this.prepareAgain(version);
      throw new Error("Void is preparing this update again. Update will be back in a moment.");
    }
    // Native installers can close windows before Electron runs the app's before-quit handlers.
    await this.actions.flushReplies();
    this.restart();
  }

  /** A ready update whose installer's gone: prepared again, then offered again. */
  private async prepareAgain(version: string): Promise<void> {
    try {
      await this.prepare(version);
      if (this.found?.version === version && !this.quitting) this.show({ version, downloaded: true });
    } catch (err) {
      if (this.found?.version === version) this.show(null);
      console.error("Couldn’t prepare the update again:", err);
    }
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
    if (this.quitStarted) return;
    this.quitStarted = true;
    this.quitting = true;
    // A Mac still preparing a download gets a moment to finish, for it to go in as the app quits.
    if (this.preparing) await within(this.preparing, QUIT_PREPARE_LIMIT, TOO_SLOW).catch(() => {});
    // What mustn't go in (withdrawn, or replaced) is taken back before the app goes, and again if that fails.
    if (this.native && this.unwanted()) {
      await this.takeBack().catch(() => this.takeBack()).catch((err: unknown) => console.error("Couldn’t take back an update that’s no longer wanted: it may install as Void quits.", err));
    }
    if (this.installing || !this.found?.downloaded) {
      // BaseUpdater can still point to the previous installer while a replacement downloads.
      this.updater.autoInstallOnAppQuit = false;
      return;
    }
    // A Mac's prepared update goes in by itself. One whose installer's gone (taken away by hand), or that one that wasn't
    // wanted still holds, is prepared again as far as time allows: that replaces whatever the installer held.
    const { version } = this.found;
    if (!this.native || (this.prepared === version && !this.unwanted() && (await this.actions.installer.armed()))) return;
    try {
      await this.stage(this.native, version, QUIT_PREPARE_LIMIT);
    } catch (err) {
      console.warn("Couldn’t prepare the Mac update on quit", err);
    }
  }
}

export const confirmUpdateOnQuit = () => updates?.confirmUpdate() ?? Promise.resolve(true);
export const disarmUpdatesOnQuit = () => updates?.disarm() ?? Promise.resolve(true);
export const updateReady = () => updates?.found?.downloaded === true;
export const prepareUpdateOnQuit = () => updates?.onQuit();

/** Keep checking even when a previous release is ready. A sleeping Mac can miss many hourly checks. */
export async function keepUpdated(): Promise<void> {
  if (!app.isPackaged) return;
  const { autoUpdater } = (await import("electron-updater")).default;
  updates = new AppUpdates(autoUpdater, process.platform === "darwin" ? nativeUpdater : null, (update) => emit("update:changed", update));
  updates.start(app);
  // The last moment before the app goes: Squirrel could still have armed one that mustn't go in.
  app.on("will-quit", () => updates?.disarmNow());
}
