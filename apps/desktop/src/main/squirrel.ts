import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { exec, ExecError } from "./children";

// A Mac's update installer (Squirrel), as updates.ts drives it, and the small things its looks need.

/** Squirrel taking longer than it may to prepare one: given up on, it may still answer (AppUpdates.squirrelPrepared). */
export const TOO_SLOW = "Void took too long to prepare the update.";

/** `work`, or `message` as an error once `ms` have gone by first: it's left to finish unwaited. */
export function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** Whether release `a` is newer than `b` ("0.2.53" than "0.2.52"): numbers part by part. */
export function isNewer(a: string, b: string): boolean {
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

/** With autoInstallOnAppQuit off, electron-updater's Mac download only sets up the local ZIP server.
 * Wait for Squirrel itself to select and verify the matching signed bundle. Once it has, its installer waits for the app to quit. */
export function stageMac(native: Electron.AutoUpdater, ms: number): Promise<void> {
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

/** Till Squirrel answers what it's preparing, however late; `ms` at most. */
export function squirrelAnswered(native: Electron.AutoUpdater, ms: number): Promise<void> {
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
export function shipIt(): Installer {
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
