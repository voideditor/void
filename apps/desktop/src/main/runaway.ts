import os from "node:os";
import { exec, signal } from "./children";

/**
 * A command the app runs (an agent's, in the background or not; a preview's server) that runs away: so many processes, or so
 * much memory, that it would take the whole computer down (a dev server spawning thousands of workers once ran it out of
 * memory). Every few seconds, while one runs, each one's process group (each leads its own: children.ts) is counted with one
 * `ps`; one past either limit is stopped at once, all of it, and says why at the end of what it printed, so its chat's told.
 * A group's watched till nothing's left in it, not just till its first process ends: what that started can run on without it
 * (a dev server outliving the shell or npm that started it), and that's stopped with the command, or as the app quits.
 * Not on Windows, which has no process groups.
 */
const EVERY_MS = 5_000;
/** More processes than any build, test run or dev server starts (each starts a few per core at most). */
export const MAX_PROCESSES = 256;
/** Half the computer's memory, 4 GB at least: past that, it's on its way to taking all of it. */
export const MAX_BYTES = Math.max(4 * 1024 ** 3, os.totalmem() / 2);

/** A watched group: how to stop it saying why, and whether its first process has ended (it's let go once nothing's left). */
type Group = { stop: (why: string) => void; ended: boolean };
const watched = new Map<number, Group>();
let timer: NodeJS.Timeout | null = null;
let checking = false;

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;

/** Each watched group's processes and resident memory, from every process's group and resident size (KB). */
async function groups(): Promise<Map<number, { count: number; bytes: number }>> {
  const { stdout } = await exec("ps", ["-axo", "pgid=,rss="], { maxBuffer: 16 * 1024 * 1024 });
  const all = new Map<number, { count: number; bytes: number }>();
  for (const line of stdout.split("\n")) {
    const [pgid = 0, rss = 0] = line.trim().split(/\s+/).map(Number);
    if (!watched.has(pgid)) continue;
    const group = all.get(pgid) ?? { count: 0, bytes: 0 };
    group.count += 1;
    group.bytes += rss * 1024;
    all.set(pgid, group);
  }
  return all;
}

function stopTimer(): void {
  if (watched.size > 0 || !timer) return;
  clearInterval(timer);
  timer = null;
}

async function check(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    const now = await groups();
    for (const [pid, group] of watched) {
      const seen = now.get(pid);
      // Its first process gone, and nothing it started left: let go.
      if (!seen && group.ended) watched.delete(pid);
      if (!seen || (seen.count <= MAX_PROCESSES && seen.bytes <= MAX_BYTES)) continue;
      group.stop(`[Stopped by the app: it was running ${seen.count} processes using ${gb(seen.bytes)}, past its limit of ${MAX_PROCESSES} processes or ${gb(MAX_BYTES)}, which would take the computer down.]`);
    }
    stopTimer();
  } catch {
    // ps not there, or too slow this once: the next check tries again.
  } finally {
    checking = false;
  }
}

/** A watched group's: its first process ended (watched on till nothing's left), and whether anything of it may still run. */
export interface Watching {
  ended: () => void;
  alive: () => boolean;
}

/** The group `pid` leads, watched till nothing's left in it: `stop` stops it, all of it, saying why. */
export function watch(pid: number | undefined, stop: (why: string) => void): Watching {
  if (pid === undefined || process.platform === "win32") {
    let ended = false;
    return { ended: () => void (ended = true), alive: () => !ended };
  }
  const group: Group = { stop, ended: false };
  watched.set(pid, group);
  // Never what keeps the app from quitting.
  timer ??= setInterval(() => void check(), EVERY_MS).unref();
  return { ended: () => void (group.ended = true), alive: () => watched.get(pid) === group };
}

/** As the app quits: what's left of groups whose first process has ended (the app's own stop no longer reaches them), killed. */
export function stopLeftovers(): void {
  for (const [pid, group] of watched) if (group.ended) signal(pid, true, "SIGKILL");
}
