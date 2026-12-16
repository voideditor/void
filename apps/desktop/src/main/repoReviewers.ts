import { randomUUID } from "node:crypto";
import { titled } from "../shared/instructions";
import type { RepoReviewer, ReviewWhen, Thread } from "../shared/types";
import { deleteBot, setBotInstructions } from "./cloud";
import { dataFile, store } from "./data";
import { forget, remember } from "./reviewerMemories";
import { makeReviewer } from "./reviewers";
import { writeSpec } from "./specFiles";

/**
 * The projects' PR reviewers (repo-reviewers.json; docs/design.md, PR reviewers): each reviews every commit in its project's
 * tasks, a pull request or not, made before it or after, here (prReviews.ts). Those that reviewed every pull request in the
 * cloud (pr, its bot) are kept, but out of the app's state (state.ts), and none's made: the cloud's out of the app for now.
 */
const file = dataFile<RepoReviewer[]>("repo-reviewers.json", () => []);

/** What every new project starts with: three reviewers of each commit, each sure its tests cover what it's for. */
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

/**
 * Saved, named (else by its instructions' first line), as one that runs here: the cloud's off for now. Its instructions a
 * document, titled Instructions (A bot).
 */
export async function add(...given: Pick<RepoReviewer, "projectId" | "name" | "instructions">[]): Promise<void> {
  const added = given.map((r): RepoReviewer => ({ ...r, id: randomUUID(), name: r.name.trim() || (r.instructions.split("\n")[0] ?? "").slice(0, 60), instructions: titled(r.instructions), runs: { kind: "local" } }));
  await file.change((all) => [...all, ...added]);
}

/** What it checks, changed on its page (A bot): its bot in the cloud's too, one it has. */
export async function setInstructions(id: string, instructions: string): Promise<void> {
  const saved = (await list()).find((r) => r.id === id);
  if (!saved) return;
  if (saved.runs.kind === "pr") await setBotInstructions(saved.runs.bot, instructions).catch(() => {});
  await file.change((all) => all.map((r) => (r.id === id ? { ...r, instructions } : r)));
}

/** A new project's own: Code quality, UI quality and Flash. */
export const addDefaults = (projectId: string): Promise<void> => add(...DEFAULTS.map((r) => ({ ...r, projectId })));

/** A project's PR reviewers that run here: each reviews every commit (one saved from a task's reviewers is every task's instead). */
export const localOf = async (projectId: string): Promise<RepoReviewer[]> => (await list()).filter((r) => r.projectId === projectId && r.runs.kind === "local" && !r.when);

/** A project's tasks going on: each its Swarm Manager, its worktree's first chat with no role (not an agent's branch's, nor archived). */
async function swarmManagers(projectId: string): Promise<Thread[]> {
  const [threads, layout] = await Promise.all([store.threads(), store.layout()]);
  const managers = new Map<string, Thread>();
  for (const t of [...threads].sort((a, b) => a.createdAt - b.createdAt)) {
    const where = t.worktreePath;
    if (t.projectId !== projectId || !where || t.role || t.archivedAt || t.unassigned) continue;
    if (!Object.hasOwn(layout.branches, where) && !layout.archivedWorktrees.includes(where) && !managers.has(where)) managers.set(where, t);
  }
  return [...managers.values()];
}

/** A copy of `saved` in the task of `manager`, unless it has one: its instructions, when it reviews and its model. */
async function copyInto(manager: Thread, saved: RepoReviewer): Promise<void> {
  const has = (await store.threads()).some((t) => t.repoReviewer === saved.id && t.worktreePath === manager.worktreePath);
  if (!has) await makeReviewer(manager, saved.instructions, false, { ...(saved.when && { when: saved.when }), ...(saved.model && { model: saved.model }), saved: saved.id });
}

/**
 * A task's reviewer saved to its project (its bar's Save to project; docs/design.md, A task), or saved again: what it checks
 * (its instructions), when it reviews and its model, and what was said to it in its chat, kept as a memory of its own
 * (reviewerMemories.ts), never the chat itself. Saved the first time, it becomes the saved one's copy, and every other task
 * going on in the project gets one, as each new one will (forNewSwarm); saved again (from any copy), every copy reviews as it
 * says from then on.
 */
export async function save(from: Thread, name: string, instructions: string): Promise<void> {
  if (!from.projectId) throw new Error("Only a project's reviewer can be saved to it.");
  const kept = (await list()).find((r) => r.id === from.repoReviewer);
  const saved: RepoReviewer = {
    id: kept?.id ?? randomUUID(),
    projectId: from.projectId,
    name: kept?.name ?? name,
    instructions,
    runs: { kind: "local" },
    when: from.reviewWhen ?? "done",
    from: kept?.from ?? from.id,
    ...(from.model !== undefined && { model: from.model }),
  };
  await remember(saved.id, from);
  await file.change((all) => (kept ? all.map((r) => (r.id === saved.id ? saved : r)) : [...all, saved]));
  if (!kept) {
    await store.update(from.id, (t) => void (t.repoReviewer = saved.id));
    for (const manager of await swarmManagers(saved.projectId)) if (manager.worktreePath !== from.worktreePath) await copyInto(manager, saved);
    return;
  }
  // Every copy as it's saved now: its instructions (its spec file, which its reviews read) and its model.
  for (const copy of (await store.threads()).filter((t) => t.repoReviewer === saved.id && t.id !== from.id)) {
    await writeSpec(copy.id, `${instructions}\n`);
    await store.update(copy.id, (t) => {
      if (saved.model !== undefined) t.model = saved.model;
    });
  }
}

/** When a task's reviewer reviews: its saved one's too, and so every copy of it. */
export async function setWhen(reviewer: Thread, when: ReviewWhen): Promise<void> {
  const id = reviewer.repoReviewer;
  const set = (t: Thread) => {
    if (when === "pr") t.reviewWhen = "pr";
    else delete t.reviewWhen;
  };
  if (!id) {
    await store.update(reviewer.id, set);
    return;
  }
  await file.change((all) => all.map((r) => (r.id === id ? { ...r, when } : r)));
  for (const t of (await store.threads()).filter((thread) => thread.repoReviewer === id)) await store.update(t.id, set);
}

/** A new task's copies of its project's saved reviewers (those saved from tasks'). */
export async function forNewSwarm(manager: Thread): Promise<void> {
  for (const saved of (await list()).filter((r) => r.projectId === manager.projectId && r.when && r.runs.kind === "local")) await copyInto(manager, saved);
}

/** Taken off its project: a bot it had in the cloud gone; a task's reviewer agents copied from it (before they weren't) that never ran go, the others stay theirs alone. */
export async function remove(id: string): Promise<void> {
  const saved = (await list()).find((r) => r.id === id);
  if (!saved) return;
  if (saved.runs.kind === "pr") await deleteBot(saved.runs.bot).catch(() => {});
  await file.change((all) => all.filter((r) => r.id !== id));
  await forget(id);
  for (const t of (await store.threads()).filter((thread) => thread.repoReviewer === id)) {
    // A copy that never replied (its instructions its only message) goes; the one it was saved from, and any that ran, stay.
    if (t.id !== saved.from && !t.messages.some((m) => m.role === "assistant")) await store.deleteThread(t.id);
    else
      await store.update(t.id, (thread) => {
        delete thread.repoReviewer;
        delete thread.cloudBot;
      });
  }
}
