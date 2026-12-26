/**
 * Whether `pid` is another process that's running, one of this user's (one of another's can't be an app of theirs). Apps with
 * one data folder open: an installed copy and a development build can have it open at once (on macOS, where nothing stops a
 * second one; the checks', hidden, anywhere). A reply going in it is the app's that started it (replyDrafts.ts): another app
 * leaves it be while that one's open, and takes it up once it's gone.
 */
export function anotherInstance(pid: number): boolean {
  if (pid === process.pid || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
