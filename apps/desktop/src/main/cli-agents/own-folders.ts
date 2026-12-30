import { chmodSync, lstatSync, mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The app's own folders, which an agent's started in where there's no project's: in the user's home (or the checks' data folder),
 * never the temp folder. An agent takes what's in its folder, and in those above it, for its project's settings, and OpenCode runs
 * the commands they name; on Linux every account on the computer can write in the temp folder.
 */
const ROOT = () => (process.env.VOID_DATA_DIR ? path.resolve(process.env.VOID_DATA_DIR) : path.join(os.homedir(), ".void"));

/** One of them, made if it isn't there: a real folder, the user's own, that no other account can open. */
function ownFolder(name: string): string {
  const dir = path.join(ROOT(), name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Not followed, if it's a link: that isn't a folder.
  const is = lstatSync(dir);
  // Windows has no user IDs, and its home folders are each user's own.
  const mine = !process.getuid || is.uid === process.getuid();
  if (!is.isDirectory() || !mine) throw new Error(`Void can't use ${dir}, because it isn't a folder of yours. Remove it, then try again.`);
  if (is.mode & 0o077) chmodSync(dir, 0o700);
  return dir;
}

/** Where an agent works for a chat with no folder, and for what's asked of it outside any chat. */
export const noFolder = (): string => ownFolder("no-folder");

/** An empty one, for a look at what an agent offers: whoever asks for it removes it. */
export const emptyFolder = (name: string): string => mkdtempSync(path.join(ownFolder("empty"), `${name}-`));
