import { exec } from "./children";

/**
 * Apps with one data folder open: an installed copy and a development build can have it open at once (on macOS, where nothing
 * stops a second one; the checks', hidden, anywhere). What's going in it is the app's that started it, a reply (replyDrafts.ts)
 * or a review (prReviews.ts): another app leaves it be while that one's open, and takes it up once it's gone.
 */
export interface AppProcess {
  pid: number;
  /** When it started (ms since the epoch): a process given its id since it ended isn't taken for it. */
  since: number;
}

/** This app's main process. */
export const thisApp: AppProcess = { pid: process.pid, since: Math.round(Date.now() - process.uptime() * 1000) };

/** Whether `pid` is another process that's running, one of this user's (one of another's can't be an app of theirs). */
export function anotherInstance(pid: number): boolean {
  if (pid === process.pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Started within this of when it says it did: ps gives whole seconds, and an app's own clock starts a moment after it. */
const SLACK = 10_000;

/** When a process started, as ps says; null where it can't say (on Windows, or ps failing). */
async function startOf(pid: number): Promise<number | null> {
  if (process.platform === "win32") return null;
  const said = await exec("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } }).then(
    ({ stdout }) => Date.parse(stdout.trim()),
    () => Number.NaN,
  );
  return Number.isNaN(said) ? null : said;
}

/** Whether `app` is still open: this one, or another whose process is still running, started then (or ps can't say). */
export async function stillOpen(app: AppProcess): Promise<boolean> {
  if (app.pid === thisApp.pid) return Math.abs(app.since - thisApp.since) < SLACK;
  if (!anotherInstance(app.pid)) return false;
  const started = await startOf(app.pid);
  return started === null || Math.abs(started - app.since) < SLACK;
}
