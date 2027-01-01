import { execFileSync } from "node:child_process";
import path from "node:path";
import { app } from "electron";
import { store } from "./data";

/**
 * One copy of the app to a data folder, its lock the folder's (openStore set it). Another copy given the same folder (a
 * checkout's started beside the installed app: `pnpm --filter @void/desktop start`) goes before it starts: its start would take
 * every reply going here for one a quit had cut off, and stop them all at once (Dec 31, it did). Opening the app again brings this
 * one forward (`onSecond`, with what it was opened with); one given a folder of its own (VOID_DATA_DIR) starts beside it. The
 * checks, hidden, each with a folder of its own, take no lock; a hidden copy on the real folder (a script that left out its
 * folder, or named the real one) is kept out as any copy there is.
 */
export function oneCopy(hidden: boolean, onSecond: (argv: string[]) => void): void {
  const real = !process.env.VOID_DATA_DIR || named(store.dir);
  if ((real && installedRuns()) || ((real || !hidden) && !app.requestSingleInstanceLock())) {
    console.error("Void is already running with this data folder; set VOID_DATA_DIR to run this copy beside it.");
    app.exit(0);
    return;
  }
  if (!hidden) app.on("second-instance", (_event, argv) => onSecond(argv));
}

/** A folder named (VOID_DATA_DIR) that's the real one after all. Where the system can't say where that is (as on Windows in CI), it isn't. */
function named(dir: string): boolean {
  try {
    return path.resolve(dir) === path.resolve(app.getPath("appData"), "Void Desktop");
  } catch {
    return false;
  }
}

/**
 * For a checkout's copy on the Mac, on the real folder: whether the installed app runs. An installed app from before this lock
 * takes none on the Mac, so the lock alone would let this copy start beside it.
 */
function installedRuns(): boolean {
  if (process.platform !== "darwin" || app.isPackaged) return false;
  try {
    const ps = execFileSync("/bin/ps", ["-axo", "pid=,comm="], { encoding: "utf8", timeout: 2000 });
    return ps.split("\n").some((line) => {
      const [, pid, exe] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
      return Number(pid) !== process.pid && (exe ?? "").endsWith("/Void.app/Contents/MacOS/Void");
    });
  } catch {
    return false;
  }
}
