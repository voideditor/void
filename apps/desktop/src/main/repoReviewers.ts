import { randomUUID } from "node:crypto";
import { PRIORITIES, type Effort, type Priority, type RepoReviewer, type ReviewerTiming } from "../shared/types";
import { deleteBot, setBotInstructions } from "./cloudBots";
import { dataFile } from "./data";

/**
 * The projects' PR reviewers (repo-reviewers.json; docs/design.md, PR reviewers): each reviews every commit in its project's
 * tasks, a pull request or not, made before it or after, here (prReviews.ts). Those that reviewed every pull request in the
 * cloud (pr, its bot) are kept, but out of the app's state (state.ts), and none's made: the cloud's out of the app for now.
 * So are those saved from a task's reviewer agent (`when`), from while tasks had those: never run (localOf).
 */
const file = dataFile<RepoReviewer[]>("repo-reviewers.json", () => []);

/** What earlier versions gave every new project (a new one now starts with none): dropped where they're still as made (dropOldDefaults). */
const OLD_DEFAULTS: Pick<RepoReviewer, "name" | "instructions">[] = [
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
 * Saved, named (else by its instructions' first line, till the model names it: threads.ts), as one that runs here: the
 * cloud's off for now. Its instructions as typed, its page's message (A bot). Those saved, as saved.
 */
export async function add(...given: Pick<RepoReviewer, "projectId" | "name" | "instructions" | "model" | "effort" | "fast" | "priority">[]): Promise<RepoReviewer[]> {
  if (given.some((r) => r.priority !== undefined && !PRIORITIES.includes(r.priority))) throw new Error("That's no priority.");
  const added = given.map((r): RepoReviewer => ({ ...r, id: randomUUID(), name: r.name.trim() || (r.instructions.split("\n")[0] ?? "").slice(0, 60), runs: { kind: "local" } }));
  await file.change((all) => [...all, ...added]);
  return added;
}

/** What it checks, changed on its page (A bot): its bot in the cloud's too, one it has. */
export async function setInstructions(id: string, instructions: string): Promise<void> {
  const saved = (await list()).find((r) => r.id === id);
  if (!saved) return;
  if (saved.runs.kind === "pr") await setBotInstructions(saved.runs.bot, instructions).catch(() => {});
  await file.change((all) => all.map((r) => (r.id === id ? { ...r, instructions } : r)));
}

/** Its name, as its row's Rename on the board leaves it: trimmed; empty, as it was. */
export async function rename(id: string, name: string): Promise<void> {
  const named = name.replace(/\s+/g, " ").trim();
  if (named) await file.change((all) => all.map((r) => (r.id === id ? { ...r, name: named } : r)));
}

/** Named by the model in place of `was`, its first line: unless it's been renamed since (or it's gone). Whether it was. */
export async function renameIf(id: string, was: string, name: string): Promise<boolean> {
  let named = false;
  await file.change((all) =>
    all.map((r) => {
      if (r.id !== id || r.name !== was) return r;
      named = true;
      return { ...r, name };
    }),
  );
  return named;
}

/**
 * The model its reviews reply with, picked on its page (A bot), and that model's effort and fast mode: none given, the
 * model's own (as a chat another starts has them, chatSettings.ts inheritedSettings).
 */
export async function setSettings(id: string, { model, effort, fast }: { model: string; effort?: Effort | undefined; fast?: boolean | undefined }): Promise<void> {
  await file.change((all) =>
    all.map((r) => {
      if (r.id !== id) return r;
      const { model: _model, effort: _effort, fast: _fast, ...rest } = r;
      return { ...rest, model, ...(effort && { effort }), ...(fast && { fast: true as const }) };
    }),
  );
}

/** Its priority, as a task's (its row's ⋯ on the board): one of a task's, or none. */
/** What the window may say of when a bot's to run (it's checked: the window's word isn't trusted). */
const TIMINGS: readonly string[] = ["pr", "finish"] satisfies ReviewerTiming[];

/** When it's to run, picked on its page: on each pull request or major change (the default, none kept) or when sessions finish. */
export async function setTiming(id: string, timing: ReviewerTiming): Promise<void> {
  if (!TIMINGS.includes(timing)) throw new Error("That's no time to run.");
  await file.change((all) =>
    all.map((r) => {
      if (r.id !== id) return r;
      const { timing: _, ...rest } = r;
      return timing === "finish" ? { ...rest, timing } : rest;
    }),
  );
}

export async function setPriority(id: string, priority: Priority | null): Promise<void> {
  if (priority !== null && !PRIORITIES.includes(priority)) throw new Error("That's no priority.");
  await file.change((all) =>
    all.map((r) => {
      if (r.id !== id) return r;
      const { priority: _, ...rest } = r;
      return priority ? { ...rest, priority } : rest;
    }),
  );
}

/**
 * Earlier versions' defaults, gone from every project they're still on as they were made (here, their name and instructions
 * untouched); one changed is the user's, and stays. Their runs stay their tasks' (their Background tab).
 */
export async function dropOldDefaults(): Promise<void> {
  const old = (r: RepoReviewer) => r.runs.kind === "local" && OLD_DEFAULTS.some((d) => d.name === r.name && d.instructions === r.instructions);
  if ((await list()).some(old)) await file.change((all) => all.filter((r) => !old(r)));
}

/** A project's PR reviewers that run here: each reviews every commit (not one saved from a task's reviewer agent, `when`). */
export const localOf = async (projectId: string): Promise<RepoReviewer[]> => (await list()).filter((r) => r.projectId === projectId && r.runs.kind === "local" && !r.when);

/** Taken off its project: a bot it had in the cloud gone too. */
export async function remove(id: string): Promise<void> {
  const saved = (await list()).find((r) => r.id === id);
  if (!saved) return;
  if (saved.runs.kind === "pr") await deleteBot(saved.runs.bot).catch(() => {});
  await file.change((all) => all.filter((r) => r.id !== id));
}
