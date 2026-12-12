import { randomUUID } from "node:crypto";
import type { RepoReviewer, Thread } from "../shared/types";
import { deleteBot, newBot } from "./cloud";
import { dataFile, store as appStore } from "./data";
import { userMessage } from "./messages";
import { origin } from "./origin";
import { writeSpec } from "./specFiles";
import type { Store } from "./store";

/**
 * Reviewers saved to their projects' repos (repo-reviewers.json): each one copied into every swarm of its project (made as the
 * swarm is), running there once its other agents finish, or on every pull request (its bot in the cloud).
 */
const file = dataFile<RepoReviewer[]>("repo-reviewers.json", () => []);
type Runs = RepoReviewer["runs"]["kind"];

/** A swarm's copy of a saved reviewer: which it is, and its bot if it runs on every pull request. */
const linkOf = (saved: RepoReviewer) => ({ repoReviewer: saved.id, ...(saved.runs.kind === "pr" && { cloudBot: saved.runs.bot }) });
const runsAs = async (r: Pick<RepoReviewer, "projectId" | "name" | "instructions">, runs: Runs): Promise<RepoReviewer["runs"]> =>
  runs === "pr" ? { kind: "pr", bot: await newBot(r.projectId, r.name, r.instructions) } : { kind: "local" };
const dropBot = async (r: RepoReviewer) => {
  if (r.runs.kind === "pr") await deleteBot(r.runs.bot).catch(() => {});
};
const copies = async (id: string) => (await appStore.threads()).filter((t) => t.repoReviewer === id);
const link = (threadId: string, saved: RepoReviewer) =>
  appStore.update(threadId, (t) => {
    delete t.cloudBot;
    Object.assign(t, linkOf(saved));
  });
const find = async (id: string) => (await file.read()).find((r) => r.id === id);

/** A reviewer agent in a swarm: a chat in its worktree, beside its manager, its instructions its spec. */
export async function makeReviewer(store: Store, manager: Thread, instructions: string, saved?: RepoReviewer): Promise<Thread> {
  const words = instructions.trim();
  const now = Date.now();
  const { projectId, worktreePath, worktreeLabel, model } = manager;
  const thread: Thread = {
    id: randomUUID(),
    projectId,
    worktreePath,
    worktreeLabel,
    title: "Reviewer",
    createdAt: now,
    updatedAt: now,
    mode: "legacy",
    role: "reviewer",
    ...(model !== undefined && { model }),
    ...(saved && linkOf(saved)),
    ...(await origin(manager)),
    // What it checks: its first message, as a task's is (and its spec file, which its reviews read).
    messages: words ? [userMessage(words, [], now, [])] : [],
  };
  await writeSpec(thread.id, `${words}\n`);
  await store.saveThread(thread);
  return thread;
}

/** A project's swarms going on: each its manager, its worktree's first chat with no role (not an agent's branch's, nor archived). */
async function swarmManagers(projectId: string): Promise<Thread[]> {
  const [threads, layout] = await Promise.all([appStore.threads(), appStore.layout()]);
  const managers = new Map<string, Thread>();
  for (const t of [...threads].sort((a, b) => a.createdAt - b.createdAt)) {
    const where = t.worktreePath;
    if (t.projectId !== projectId || !where || t.role || t.archivedAt || t.unassigned) continue;
    if (!Object.hasOwn(layout.branches, where) && !layout.archivedWorktrees.includes(where) && !managers.has(where)) managers.set(where, t);
  }
  return [...managers.values()];
}

export const list = (): Promise<RepoReviewer[]> => file.read();

/**
 * Saved (named, else by its instructions' first line), from a swarm's reviewer (`from`, which becomes a copy) or from words alone;
 * every other swarm of the project's gets a copy.
 */
export async function add(input: Omit<RepoReviewer, "id" | "runs"> & { runs: Runs }, from?: Thread): Promise<void> {
  const name = input.name.trim() || (input.instructions.split("\n")[0] ?? "").slice(0, 60);
  const saved: RepoReviewer = { id: randomUUID(), projectId: input.projectId, name, instructions: input.instructions, runs: await runsAs({ ...input, name }, input.runs) };
  // Its copy linked first: once the list has it, its copy says so.
  if (from) await link(from.id, saved);
  await file.change((all) => [...all, saved]);
  for (const manager of await swarmManagers(input.projectId)) if (manager.worktreePath !== from?.worktreePath) await makeReviewer(appStore, manager, saved.instructions, saved);
}

/** Its bot made or gone, and each copy running so. */
export async function setRuns(id: string, runs: Runs): Promise<void> {
  const saved = await find(id);
  if (!saved || saved.runs.kind === runs) return;
  await dropBot(saved);
  const next: RepoReviewer = { ...saved, runs: await runsAs(saved, runs) };
  await file.change((all) => all.map((r) => (r.id === id ? next : r)));
  for (const t of await copies(id)) await link(t.id, next);
}

/** Taken off its repo: its bot gone; its copies that never ran go, the others stay theirs alone. */
export async function remove(id: string): Promise<void> {
  const saved = await find(id);
  if (!saved) return;
  await dropBot(saved);
  await file.change((all) => all.filter((r) => r.id !== id));
  for (const t of await copies(id)) {
    if (t.messages.length === 0) await appStore.deleteThread(t.id);
    else
      await appStore.update(t.id, (thread) => {
        delete thread.repoReviewer;
        delete thread.cloudBot;
      });
  }
}

/** A new swarm's copies of its project's saved reviewers. */
export async function forNewSwarm(manager: Thread): Promise<void> {
  for (const saved of (await file.read()).filter((r) => r.projectId === manager.projectId)) await makeReviewer(appStore, manager, saved.instructions, saved);
}
