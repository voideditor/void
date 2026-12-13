import { randomUUID } from "node:crypto";
import type { RepoReviewer } from "../shared/types";
import { deleteBot } from "./cloud";
import { dataFile, store } from "./data";

/**
 * The projects' PR reviewers (repo-reviewers.json; docs/design.md, PR reviewers): each reviews every new commit on its
 * project's tasks' branches with a pull request open, here (prReviews.ts). Those that reviewed every pull request in the
 * cloud (pr, its bot) are listed still, but none's made while the cloud's off.
 */
const file = dataFile<RepoReviewer[]>("repo-reviewers.json", () => []);
/** When each was made, by its id (one made before this was kept: when it was first looked for), so it never reviews older commits. */
const made = dataFile<Record<string, number>>("repo-reviewers-made.json", () => ({}));

/** What every new project starts with: three reviewers of each new commit, each sure its tests cover what it's for. */
const DEFAULTS: Pick<RepoReviewer, "name" | "instructions">[] = [
  {
    name: "Code quality",
    instructions: "Ensure tests exist (and relevant ones were run) to cover each change, and that the code is simple: no duplicated logic, dead code or needless complexity.",
  },
  {
    name: "UI quality",
    instructions: "Ensure tests exist (and relevant ones were run) to check that every screen it changes looks right in light and dark: aligned, consistent with the app's style guide, nothing cut off or overlapping.",
  },
  {
    name: "Flash",
    instructions: "Ensure tests exist (and relevant ones were run) to show that nothing flashes, flickers or jumps as it loads: each screen it changes appears whole, at once, with nothing arriving late.",
  },
];

export const list = (): Promise<RepoReviewer[]> => file.read();

/** Saved, named (else by its instructions' first line), as one that runs here: the cloud's off for now. */
export async function add(...given: Pick<RepoReviewer, "projectId" | "name" | "instructions">[]): Promise<void> {
  const added = given.map((r): RepoReviewer => ({ ...r, id: randomUUID(), name: r.name.trim() || (r.instructions.split("\n")[0] ?? "").slice(0, 60), runs: { kind: "local" } }));
  const now = Date.now();
  await made.change((all) => ({ ...all, ...Object.fromEntries(added.map((r) => [r.id, now])) }));
  await file.change((all) => [...all, ...added]);
}

/** A new project's own: Code quality, UI quality and Flash. */
export const addDefaults = (projectId: string): Promise<void> => add(...DEFAULTS.map((r) => ({ ...r, projectId })));

/** A project's reviewers that run here, each with when it was made. */
export async function localOf(projectId: string): Promise<{ reviewer: RepoReviewer; since: number }[]> {
  const local = (await list()).filter((r) => r.projectId === projectId && r.runs.kind === "local");
  let when = await made.read();
  if (local.some((r) => when[r.id] === undefined)) {
    const now = Date.now();
    when = await made.change((all) => ({ ...Object.fromEntries(local.map((r) => [r.id, now])), ...all }));
  }
  return local.map((reviewer) => ({ reviewer, since: when[reviewer.id] ?? Date.now() }));
}

/** Taken off its project: a bot it had in the cloud gone; a task's reviewer agents copied from it (before they weren't) that never ran go, the others stay theirs alone. */
export async function remove(id: string): Promise<void> {
  const saved = (await list()).find((r) => r.id === id);
  if (!saved) return;
  if (saved.runs.kind === "pr") await deleteBot(saved.runs.bot).catch(() => {});
  await file.change((all) => all.filter((r) => r.id !== id));
  await made.change(({ [id]: _, ...others }) => others);
  for (const t of (await store.threads()).filter((thread) => thread.repoReviewer === id)) {
    if (t.messages.length === 0) await store.deleteThread(t.id);
    else
      await store.update(t.id, (thread) => {
        delete thread.repoReviewer;
        delete thread.cloudBot;
      });
  }
}
