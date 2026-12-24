import { putSettings, type SettingsChange } from "./chatSettings";
import type { Effort } from "./types";

/** An agent a project keeps: what a bot (bots.ts) and a PR reviewer (prReviewers.ts) have alike, so both are set up on the same page. */
export interface ProjectAgent {
  id: string;
  projectId: string;
  name: string;
  /** What it does. */
  instructions: string;
  /** Its model, and that model's effort and fast mode, as a new session's box has them. */
  model?: string;
  effort?: Effort;
  fast?: true;
}

/** What's changed of one. */
export type ProjectAgentChange = Partial<Pick<ProjectAgent, "name" | "instructions">> & Omit<SettingsChange, "autoApprove">;

/** `agent` with `change` made: a model picked comes with its effort and fast mode, in place of those it had. */
export function withChange<T extends ProjectAgent>(agent: T, { model, effort, fast, ...change }: ProjectAgentChange): T {
  const next = { ...agent, ...change };
  if (model !== undefined) putSettings(next, { model, ...(effort && { effort }), ...(fast && { fast: true as const }) });
  return next;
}

/** Which one it is. */
export type ProjectAgentKind = "bot" | "reviewer";

/** What each is called till its instructions name it. */
export const NEW_NAMES: Record<ProjectAgentKind, string> = { bot: "New bot", reviewer: "New PR reviewer" };

/** Whether it's still called that (or New bot 2, another in its project). */
export const isUnnamed = (kind: ProjectAgentKind, name: string): boolean => new RegExp(`^${NEW_NAMES[kind]}(?: \\d+)?$`).test(name);

/** Next to nothing written (under 5 words: the user's number, Dec 18): too little to name one by. */
export const barelyWritten = (instructions: string): boolean => instructions.split(/\s+/).filter(Boolean).length < 5;
