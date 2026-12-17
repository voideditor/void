import type { GitAsk, GitPermissions } from "../shared/types";
import { store } from "./data";
import { hasPullRequests } from "./github";
import { emit } from "./ipc";
import type { StoredProject } from "./store";

/**
 * What a project's tasks' Swarm Managers may do with their work (docs/design.md, A project's settings: AI GitHub
 * instructions), kept on the project (`gitPermissions`): each one the user's picked, the rest as at first. At first they
 * commit, and ask before each step that leaves this Mac (a push, a pull request opened, one merged); they make pull requests
 * if the user's GitHub has one of theirs (where that can't be told, they don't).
 */

const isAsk = (value: unknown): value is GitAsk => value === "allow" || value === "ask";
const isOn = (value: unknown): value is boolean => typeof value === "boolean";

/** What each instruction can be: on or off, or one of a step's two (of its own accord, or asked first). */
const KINDS: Record<keyof GitPermissions, (value: unknown) => boolean> = { commits: isOn, push: isAsk, prs: isOn, create: isAsk, merge: isAsk };
const isKey = (key: string): key is keyof GitPermissions => Object.hasOwn(KINDS, key);

/** A change to a project's instructions as it may be kept; one that can't be, refused. */
export function gitChange(change: Partial<GitPermissions>): Partial<GitPermissions> {
  const entries = Object.entries(change);
  if (!entries.every(([key, value]) => isKey(key) && KINDS[key](value))) throw new Error("That's no GitHub instruction.");
  return Object.fromEntries(entries);
}

/**
 * Whether their GitHub has a pull request of theirs: asked once a run of the app. Answered yes, the page's told, as a
 * project's instructions that weren't picked read from it.
 */
let made: Promise<boolean> | null = null;
let answered: boolean | null = null;
const madePullRequests = (): Promise<boolean> =>
  (made ??= hasPullRequests().then(
    (found) => {
      answered = found === true;
      if (answered) emit("state:changed");
      return answered;
    },
    () => (answered = false),
  ));

const permissions = (saved: Partial<GitPermissions>, prs: boolean): GitPermissions => ({
  commits: isOn(saved.commits) ? saved.commits : true,
  push: isAsk(saved.push) ? saved.push : "ask",
  prs: isOn(saved.prs) ? saved.prs : prs,
  create: isAsk(saved.create) ? saved.create : "ask",
  merge: isAsk(saved.merge) ? saved.merge : "ask",
});

/** A project's, as they are now, never waiting on GitHub (the page's state, a worktree's status): till it's answered, no pull requests. */
export function gitPermissionsOf(project: StoredProject | undefined): GitPermissions {
  void madePullRequests();
  return permissions(project?.gitPermissions ?? {}, answered === true);
}

/** A project's, its pull requests' default waited for (a Swarm Manager's tools act on them). */
export async function gitPermissions(projectId: string): Promise<GitPermissions> {
  const saved = (await store.projects()).find((p) => p.id === projectId)?.gitPermissions ?? {};
  return permissions(saved, isOn(saved.prs) || (await madePullRequests()));
}
