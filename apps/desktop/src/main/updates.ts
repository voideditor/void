import { app, autoUpdater as nativeUpdater, dialog } from "electron";
import type { AppUpdater, ProgressInfo } from "electron-updater";
import type { AppUpdate } from "../shared/types";
import { appWindow, emit, type Handlers } from "./ipc";
import { replyingThreads } from "./replies";
import { flushReplies } from "./replyDrafts";
import { isNewer, shipIt, squirrelAnswered, stageMac, TOO_SLOW, within, type Installer } from "./squirrel";

const HOURLY = 60 * 60 * 1000;
/** A look at the releases taking longer is given up, for the next look to try again. */
const LOOK_LIMIT = 30_000;
/** Update clicked: GitHub's asked whether what's ready was withdrawn, for this long at most. */
const CLICK_LOOK_LIMIT = 3000;
/** Squirrel unpacks the app (1 GB) and checks its signature: half a minute on an M1. Given up after this. */
const PREPARE_LIMIT = 5 * 60_000;
/** Quitting while it prepares one: this long for it to finish, so it goes in as the app quits. */
const QUIT_PREPARE_LIMIT = 15_000;
let updates: AppUpdates | undefined;

/** Whether GitHub's `latest` means `version`'s withdrawn: none's latest now, or an earlier one is. */
const withdrawnBy = (latest: string | null, version: string) => latest !== version && (latest === null || !isNewer(latest, version));

export const updateHandlers = {
  appUpdate: () => updates?.found ?? null,
  installUpdate: () => updates?.install(),
  checkForUpdate: async () => (await updates?.check()) ?? null,
  appVersion: () => app.getVersion(),
} satisfies Partial<Handlers>;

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
  /** Handed to the installer (restart): what GitHub says now changes nothing. */
  private restarting = false;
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
    const lookup = this.updater.checkForUpdates().then((result) => (result?.isUpdateAvailable ? result.updateInfo.version : null));
    // Answered past the limit, a withdrawal still counts: what's offered or prepared of it is dropped then (heard).
    void lookup.then((latest) => this.heard(latest), () => {}).catch(() => {});
    return this.download(await within(lookup, LOOK_LIMIT, "Void couldn’t reach GitHub to check for updates."));
  }

  private async download(version: string | null): Promise<boolean> {
    if (this.quitting) return false;
    // Update clicked: what's ready goes in as it is, a newer release fetched after the restart. Withdrawn meanwhile, though,
    // it's dropped, and the click puts nothing in (installReady looks again before it restarts).
    if (this.installing) {
      await this.heard(version);
      return false;
    }
    // Ready, or being prepared again (prepareAgain): left as it is.
    if (this.found?.version === version && (this.found.downloaded || this.found.preparing)) return false;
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

  /** A preparation going, or given up on (too slow), whose release isn't wanted any more: Squirrel's answer could still arm its installer. */
  private stagingUnwanted(): boolean {
    return this.staging !== null && this.staging !== this.wanted;
  }

  /**
   * As a quit's confirmed, before its replies stop: nothing that mustn't go in is left with Squirrel's installer. A preparation
   * given up on whose release went is waited for (its answer could arm the installer), then what's unwanted taken back, again if
   * that fails. Still there, the user's told and the quit's called off (false): another tries again, nothing stopped meanwhile.
   */
  async disarm(): Promise<boolean> {
    if (this.quitting) return true;
    if (this.native) {
      if (this.stagingUnwanted()) await squirrelAnswered(this.native, QUIT_PREPARE_LIMIT);
      try {
        // Squirrel still at it, unanswered: it could arm the installer as the app goes, past calling the quit off.
        if (this.stagingUnwanted()) throw new Error("Squirrel is still preparing an update that was withdrawn.");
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
    if (this.native && (this.unwanted() || this.stagingUnwanted())) this.actions.installer.removeNow();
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
      // As they do once Void's back (resumeAfterQuit): the user's call, Dec 22, "your interrupted tabs will automatically be
      // resumed or something like that", over "You can easily resume your sessions after updating".
      detail: "Your interrupted sessions will resume automatically after the update.",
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
    const lookup = this.updater.checkForUpdates().then((result) => (result?.isUpdateAvailable ? result.updateInfo.version : null));
    // Answered past the moment it's given, a withdrawal still counts, up to the restart.
    void lookup.then((latest) => this.heard(latest), () => {}).catch(() => {});
    await this.heard(await within(lookup, CLICK_LOOK_LIMIT, "No answer in time.").catch(() => version));
    if (this.quitting) return;
    this.stillReady(version);
    if (!(await this.confirmUpdate())) {
      this.installing = null;
      return;
    }
    this.stillReady(version);
    // Prepared as it downloaded. Its installer gone since (taken away by hand), it's prepared again behind the scenes, offered
    // once it's ready: never a wait on a click. Withdrawn as the installer's asked about, it isn't.
    const armed = !this.native || (this.prepared === version && !this.unwanted() && (await this.actions.installer.armed()));
    this.stillReady(version);
    if (!armed) {
      this.installing = null;
      this.show({ version, downloaded: false, preparing: true });
      void this.prepareAgain(version);
      throw new Error("Void is preparing this update again. Update will be back in a moment.");
    }
    // Native installers can close windows before Electron runs the app's before-quit handlers.
    await this.actions.flushReplies();
    // Withdrawn as the user was asked, or as the chats were saved: not put in after all.
    this.stillReady(version);
    this.restart();
  }

  /**
   * GitHub's latest, heard however late (as Update's clicked, or past a look's limit): what's offered or prepared withdrawn
   * since (none's latest now, or an earlier one is), it's offered no more and taken back at once, before a quit could put it
   * in; one it fell back to is fetched behind.
   */
  private async heard(latest: string | null): Promise<void> {
    // Heard once it's restarting: the decision's made (taken back now, the installer gone, Void wouldn't open again).
    if (this.restarting || this.quitting) return;
    const offered = this.offered();
    if (!offered || !withdrawnBy(latest, offered)) return;
    if (this.found?.version === offered) this.show(latest ? { version: latest, downloaded: false } : null);
    await this.withdraw();
    if (latest && !this.installing) void this.check().catch(() => {});
  }

  /**
   * What mustn't go in withdrawn: what's ready, or being prepared (again, or still after it was given up on as too slow, with
   * nothing offered). Withdrawn, its preparing's answer is unwanted from then, and taken back (squirrelPrepared).
   */
  private offered(): string | null {
    return (this.found?.downloaded || this.found?.preparing ? this.found.version : null) ?? this.wanted;
  }

  /** What's being put in still the one that's ready; else, withdrawn, nothing goes in. */
  private stillReady(version: string): void {
    if (this.found?.downloaded && this.found.version === version) return;
    this.installing = null;
    if (this.found) void this.check().catch(() => {});
    throw new Error("This update is no longer available.");
  }

  /** A ready update whose installer's gone: prepared again, then offered again. */
  private async prepareAgain(version: string): Promise<void> {
    try {
      await this.prepare(version);
      // Withdrawn meanwhile (heard), it's not offered: Squirrel's answer was taken back (squirrelPrepared).
      if (this.found?.version === version && this.wanted === version && !this.quitting) this.show({ version, downloaded: true });
    } catch (err) {
      if (this.found?.version === version) this.show(null);
      console.error("Couldn’t prepare the update again:", err);
    }
  }

  private restart() {
    // The user may have quit while the Mac was verifying the signature.
    if (this.quitting) return;
    this.restarting = true;
    // Windows and Linux can report a failed installer launch synchronously via "error".
    let failure: Error | undefined;
    const failed = (err: Error) => { failure = err; };
    this.updater.once("error", failed);
    try {
      this.updater.quitAndInstall(true, true);
      if (failure) throw failure;
    } catch (err) {
      this.restarting = false;
      throw err;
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
