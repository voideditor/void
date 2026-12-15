import os from "node:os";
import { exec } from "./children";

/**
 * A command the app runs (an agent's, in the background or not; a preview's server) that runs away: so many processes, or so
 * much memory, that it would take the whole computer down (a dev server spawning thousands of workers once ran it out of
 * memory). Every few seconds, while one runs, each one's process group (each leads its own: children.ts) is counted with one
 * `ps`; one past either limit is stopped at once, all of it, and says why at the end of what it printed, so its chat's told.
 * Not on Windows, which has no process groups.
 */
const EVERY_MS = 5_000;
/** More processes than any build, test run or dev server starts (each starts a few per core at most). */
export const MAX_PROCESSES = 256;
/** Half the computer's memory, 4 GB at least: past that, it's on its way to taking all of it. */
export const MAX_BYTES = Math.max(4 * 1024 ** 3, os.totalmem() / 2);

const watched = new Map<number, (why: string) => void>();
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

async function check(): Promise<void> {
  if (checking) return;
  checking = true;
  try {
    for (const [pid, { count, bytes }] of await groups()) {
      if (count <= MAX_PROCESSES && bytes <= MAX_BYTES) continue;
      watched.get(pid)?.(`[Stopped by the app: it was running ${count} processes using ${gb(bytes)}, past its limit of ${MAX_PROCESSES} processes or ${gb(MAX_BYTES)}, which would take the computer down.]`);
    }
  } catch {
    // ps not there, or too slow this once: the next check tries again.
  } finally {
    checking = false;
  }
}

/** The group `pid` leads, watched till it ends (the function given back): `stop` stops it, all of it, saying why. */
export function watch(pid: number | undefined, stop: (why: string) => void): () => void {
  if (pid === undefined || process.platform === "win32") return () => {};
  watched.set(pid, stop);
  // Never what keeps the app from quitting.
  timer ??= setInterval(() => void check(), EVERY_MS).unref();
  return () => {
    watched.delete(pid);
    if (watched.size > 0 || !timer) return;
    clearInterval(timer);
    timer = null;
  };
}
