import { realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { store } from "../data";
import { worktreesOf } from "../git";

/**
 * Where work brought over goes (docs/design.md, Your work): a folder another app was used in, as the project it's of (its
 * repository's own checkout, or a plain folder), and the worktree of it the work ran in. Never Void's own folders (its data,
 * the worktrees it makes: its own agents' chats are there), the home folder itself, a temporary one, or an app's own.
 */

const inside = (folder: string, parent: string) => folder === parent || folder.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** A path as the file system has it (/tmp is /private/tmp on a Mac); as given, if it's not there. */
function real(folder: string): string {
  try {
    return realpathSync(folder);
  } catch {
    return folder;
  }
}

/** Whether work in a folder is left where it is: Void's own, the home folder, the root, a temporary or an app's own folder. */
export async function skipper(): Promise<(folder: string) => boolean> {
  const home = homedir();
  const never = [store.dir, ...(await store.ownWorktreeFolders()), tmpdir(), real(tmpdir()), "/tmp", "/private/tmp", "/var/folders", "/private/var/folders", path.join(home, "Library")];
  const own = never.map((folder) => path.resolve(folder));
  return (folder) => {
    const at = path.resolve(folder);
    return !path.isAbsolute(folder) || at === home || at === path.parse(at).root || own.some((parent) => inside(at, parent));
  };
}

/**
 * A project's folder that isn't one: a plain folder in an app's hidden one in the home folder (~/.codex/…), or the home folder.
 * A repository kept in one is (~/.dotfiles), and so is a worktree there of one kept elsewhere (an app's, as Codex makes them):
 * its project is that one's checkout.
 */
export function notAProject(place: Place): boolean {
  const home = homedir();
  const top = path.relative(home, place.root).split(path.sep)[0] ?? "";
  return place.root === home || (!place.git && inside(place.root, home) && top.startsWith("."));
}

export interface Place {
  /** The project's folder: a repository's own checkout, or a plain folder. */
  root: string;
  git: boolean;
  /** Its worktrees (a plain folder: itself), deepest first, to find the one a folder's in. */
  worktrees: { path: string; label: string }[];
}

/** Each folder's place, read once (git asked for a repository's), null for one that isn't there. */
export function placeFinder(projects: { path: string }[]): (folder: string) => Promise<Place | null> {
  const known = new Map<string, Promise<Place | null>>();
  // A folder in a plain-folder project's: that project's.
  const plain = projects.map((p) => p.path).sort((a, b) => b.length - a.length);
  const find = async (folder: string): Promise<Place | null> => {
    if (!(await stat(folder).then((s) => s.isDirectory(), () => false))) return null;
    const listed = await worktreesOf(folder).catch(() => null);
    const main = listed?.git ? listed.worktrees.find((w) => w.isMain) : undefined;
    if (listed?.git && main) {
      return { root: main.path, git: true, worktrees: listed.worktrees.map((w) => ({ path: w.path, label: w.label })).sort((a, b) => b.path.length - a.path.length) };
    }
    const root = plain.find((p) => inside(folder, p)) ?? folder;
    return { root, git: false, worktrees: [{ path: root, label: path.basename(root) }] };
  };
  return (folder) => {
    let place = known.get(folder);
    if (!place) known.set(folder, (place = find(folder)));
    return place;
  };
}

/** The worktree of a place a folder's in: its deepest; none, its own checkout. */
export const worktreeOf = (place: Place, folder: string): { path: string; label: string } =>
  place.worktrees.find((w) => inside(folder, w.path)) ?? { path: place.root, label: path.basename(place.root) };

/** Folder names, and where they are when two share one (as project suggestions name them: suggestions.ts). */
export function namesOf(roots: string[]): Map<string, string> {
  const home = homedir();
  return new Map(
    roots.map((root) => {
      const name = path.basename(root);
      const clash = roots.some((other) => other !== root && path.basename(other) === name);
      return [root, clash ? `${name} (${path.dirname(root).replace(home, "~")})` : name];
    }),
  );
}
