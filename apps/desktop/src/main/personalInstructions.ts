import path from "node:path";
import { store } from "./data";
import type { Handlers } from "./ipc";
import { readJson, writeJson } from "./store";

/**
 * The user's own instructions for every agent in every project (docs/design.md, Instructions): Settings › Instructions, or brought
 * over from another app's (imports/instructions.ts). In every chat's system prompt, before its worktree's AGENTS.md and CLAUDE.md.
 * Kept in instructions.json in the app's folder, on this computer only.
 */

/** As much as is kept: it goes in every prompt. */
export const INSTRUCTIONS_MAX = 40_000;

const file = () => path.join(store.dir, "instructions.json");
let kept: Promise<string> | null = null;

export const personalInstructions = (): Promise<string> =>
  (kept ??= readJson<{ text?: unknown }>(file()).then((saved) => (typeof saved?.text === "string" ? saved.text : ""), () => ""));

export async function setPersonalInstructions(text: string): Promise<string> {
  if (typeof text !== "string") throw new Error("Instructions are text.");
  const saved = text.trim().slice(0, INSTRUCTIONS_MAX);
  await writeJson(file(), { text: saved });
  kept = Promise.resolve(saved);
  return saved;
}

/** Them, as the system prompt has them; none written, null. */
export async function personalPrompt(): Promise<string | null> {
  const text = (await personalInstructions()).trim();
  return text ? `The user's own instructions for agents, in every project, from their settings; follow them:\n\n<instructions>\n${text}\n</instructions>` : null;
}

export const instructionHandlers = {
  getInstructions: personalInstructions,
  setInstructions: setPersonalInstructions,
} satisfies Partial<Handlers>;
