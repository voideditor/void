import type { FileUIPart } from "ai";
import { sentText } from "./spec";
import type { CreateThreadInput, Message, Thread } from "./types";

// A new chat as it's saved, the window's and the main process's alike: the window shows one being made as it will be.

/** A file's name without its folder or extension: "notes" for "docs/notes.md". */
function fileStem(filename: string): string {
  const base = filename.split(/[\\/]/).at(-1) ?? "";
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(0, dot) : base;
}

/** What a new chat's named after: its message, else (a file sent alone) its first file's name. */
export const namedAfter = (text: string, files: FileUIPart[]): string => text || fileStem(files[0]?.filename ?? "");

/** A new chat's title: the name given, else the first line of what it's named after, 80 characters at most. */
export const chatTitle = (given: string, name: string): string => (given || (name.split("\n")[0] ?? "").trim()).slice(0, 80);

/** A message's files as saved: data URLs only (an error otherwise), with their type, address and name alone. */
export function savedFiles(given: FileUIPart[] = []): FileUIPart[] {
  if (given.some((file) => !file.url.startsWith("data:"))) throw new Error("Couldn’t attach that file.");
  return given.map(({ mediaType, filename, url }): FileUIPart => ({ type: "file", mediaType, url, ...(filename !== undefined && { filename }) }));
}

/** The user's message as saved, numbered after `messages` (see sentText); with files, its parts as the AI SDK sends them: the files, then the text. */
export function userMessage(sent: { id: string; typed: string; files: FileUIPart[]; createdAt: number }, messages: { role: string; text: string }[]): Message {
  const { id, files, createdAt } = sent;
  const text = sentText(sent.typed, messages);
  const parts = [...files, ...(text ? [{ type: "text" as const, text }] : [])];
  return { id, role: "user", text, ...(files.length > 0 && { parts }), createdAt };
}

/** A new task's branch to merge into: its project's (Project.mergeInto), for one with a worktree of its own to come (`fresh`). */
export const mergeOf = (project: { mergeInto?: string | undefined } | null | undefined, fresh: boolean): Pick<Thread, "mergeInto"> =>
  fresh && project?.mergeInto ? { mergeInto: project.mergeInto } : {};

/** A branch's name as the user picks one to merge into: one git could have, not one it'd take for an option. */
export const isBranchName = (name: unknown): name is string => typeof name === "string" && name.length > 0 && name.length < 256 && !name.startsWith("-") && !/[\s~^:?*[\\]|\p{Cc}|\.\.|@\{/u.test(name);

/** A model ID a chat can keep (main/ai.ts isModel). */
const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/** What a new chat has only if it's given it: its model, its place in the backlog, its team (a project's), priority and recurring task. */
export const givenOf = (input: CreateThreadInput, inProject: boolean, backlog: boolean): Pick<Thread, "model" | "mode" | "unassigned" | "visibility" | "priority" | "recurringId"> => ({
  ...(isModel(input.model) && { model: input.model }),
  mode: input.spec ? "spec" : "legacy",
  ...(backlog && { unassigned: true }),
  ...(inProject && input.visibility && { visibility: input.visibility }),
  ...(input.priority && { priority: input.priority }),
  ...(input.recurringId ? { recurringId: input.recurringId } : {}),
});
