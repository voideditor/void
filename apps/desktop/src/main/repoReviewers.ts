import { randomUUID } from "node:crypto";
import { DEFAULT_PR_EVENTS, ruleFrom, type PrRule } from "../shared/triggers";
import type { Effort, RepoReviewer } from "../shared/types";
import { dataFile } from "./data";
import * as team from "./teamPrBots";

/**
 * The projects' PR bots (docs/design.md, PR bots): this computer's (repo-reviewers.json), and those of the projects on a team's
 * list, which are the team's (teamPrBots.ts), every member's to change. One made here before its project was on a list goes up to it.
 */
type Saved = Omit<RepoReviewer, "rule"> & {
  rule?: PrRule;
  /** Before they were triggered by pull requests: where they ran, one saved from a task's reviewer agent, and the branch each was run before merging into. */
  runs?: { kind: "local" } | { kind: "pr"; bot: string };
  when?: string;
  mergeInto?: string;
  priority?: string;
};
const file = dataFile<Saved[]>("repo-reviewers.json", () => []);

/** One whole: from before triggers, on every pull request into the branch it was run for. */
function whole({ runs: _runs, when: _when, priority: _priority, mergeInto, rule, ...bot }: Saved): RepoReviewer {
  return { ...bot, rule: ruleFrom(rule ?? { branches: mergeInto ? [mergeInto] : [] }) };
}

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

/** This computer's own: not those the old cloud ran, nor those saved from a task's reviewer agent, which never run. */
export const localBots = async (): Promise<RepoReviewer[]> => (await file.read()).filter((r) => r.runs?.kind !== "pr" && !r.when).map(whole);

/** Every one, this computer's and the teams'; one gone up to its team, the team's alone. */
export async function list(): Promise<RepoReviewer[]> {
  const [here, teams] = await Promise.all([localBots(), team.bots()]);
  const up = new Set(teams.map((b) => b.id));
  return [...here.filter((b) => !up.has(b.id)), ...teams];
}

export const ofProject = async (projectId: string): Promise<RepoReviewer[]> => (await list()).filter((r) => r.projectId === projectId);
export const find = async (id: string): Promise<RepoReviewer | undefined> => (await list()).find((r) => r.id === id);

type Made = Pick<RepoReviewer, "projectId" | "name" | "instructions" | "model" | "effort" | "fast"> & { rule?: PrRule | undefined };

/**
 * Saved, named (else by its instructions' first line, till the model names it: threads.ts): the team's, where its project's on a team's
 * list. Its rule given no events, a new bot's (DEFAULT_PR_EVENTS), whatever made it: its onboarding, Write my own, an agent.
 */
export async function add({ rule, ...given }: Made): Promise<RepoReviewer> {
  const bot: RepoReviewer = { ...given, id: randomUUID(), name: given.name.trim() || (given.instructions.split("\n")[0] ?? "").slice(0, 60), rule: ruleFrom(rule, DEFAULT_PR_EVENTS), since: Date.now() };
  if (await team.add(bot)) return (await find(bot.id)) ?? bot;
  await file.change((all) => [...all, bot]);
  return bot;
}

/** One changed: the team's there, this computer's here. Nothing for one that's gone. */
async function change(id: string, edit: (bot: RepoReviewer) => RepoReviewer): Promise<void> {
  if (await team.change(id, edit)) return;
  await file.change((all) => all.map((r) => (r.id === id ? edit(whole(r)) : r)));
}

export const setInstructions = (id: string, instructions: string): Promise<void> => change(id, (r) => ({ ...r, instructions }));
export const setRule = (id: string, rule: PrRule): Promise<void> => change(id, (r) => ({ ...r, rule: ruleFrom(rule) }));

/** Its name, as its row's Rename on the board leaves it: trimmed; empty, as it was. */
export async function rename(id: string, name: string): Promise<void> {
  const named = name.replace(/\s+/g, " ").trim().slice(0, 60);
  if (named) await change(id, (r) => ({ ...r, name: named }));
}

/** Named by the model in place of `was`, its first line: unless it's been renamed since (or it's gone). Whether it was. */
export async function renameIf(id: string, was: string, name: string): Promise<boolean> {
  if ((await find(id))?.name !== was) return false;
  await rename(id, name);
  return true;
}

/**
 * The model its reviews reply with, picked on its page (A PR bot), and that model's effort and fast mode: none given, the
 * model's own (as a chat another starts has them, chatSettings.ts inheritedSettings).
 */
export const setSettings = (id: string, { model, effort, fast }: { model: string; effort?: Effort | undefined; fast?: boolean | undefined }): Promise<void> =>
  change(id, ({ model: _model, effort: _effort, fast: _fast, ...rest }) => ({ ...rest, model, ...(effort && { effort }), ...(fast && { fast: true as const }) }));

/**
 * Earlier versions' defaults, gone from every project they're still on as they were made (here, their name and instructions
 * untouched); one changed is the user's, and stays.
 */
export async function dropOldDefaults(): Promise<void> {
  const old = (r: Saved) => r.runs?.kind === "local" && OLD_DEFAULTS.some((d) => d.name === r.name && d.instructions === r.instructions);
  if ((await file.read()).some(old)) await file.change((all) => all.filter((r) => !old(r)));
}

/** Taken off its project, its learnings with it (the team's, by the team's database). */
export async function remove(id: string): Promise<void> {
  if (!(await team.remove(id))) await dropLocal(id);
}

/** Gone from here: deleted, or the team's now. */
export async function dropLocal(id: string): Promise<void> {
  await file.change((all) => all.filter((r) => r.id !== id));
}
