import type { FileUIPart } from "ai";
import { placedAt } from "./kanban";
import type { Attachment, CreateThreadInput, Message, Steer, Thread } from "./types";

// A new chat as it's saved, the window's and the main process's alike: the window shows one being made as it will be.

/** Reorder only the messages shown when dragging. Internal reports and new arrivals keep their places. */
export function orderedSteers(steers: Steer[], ids: string[]): Steer[] {
  const order = new Map(ids.map((id, i) => [id, i]));
  const shown = (s: Steer) => !s.app && order.has(s.id);
  const moved = steers.filter(shown).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  let next = 0;
  return steers.map((s) => shown(s) ? moved[next++] ?? s : s);
}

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

/** What a new chat's called (the name given, else its message's first line; with a file alone, the file's), and its branch. */
export function namesOf(input: CreateThreadInput, text: string, files: FileUIPart[]) {
  const given = input.title?.trim() ?? "";
  const name = namedAfter(text, files);
  return { given, title: chatTitle(given, name), branch: input.worktreeName?.trim() || given || name };
}

/** A message's files as saved: data URLs only (an error otherwise), with their type, address, name and where they came from alone. */
export function savedFiles(given: Attachment[] = []): Attachment[] {
  if (given.some((file) => !file.url.startsWith("data:"))) throw new Error("Couldn’t attach that file.");
  return given.map(({ mediaType, filename, url, from }): Attachment => ({ type: "file", mediaType, url, ...(filename !== undefined && { filename }), ...(typeof from === "string" && from && { from }) }));
}

/** With files, keep the parts as the AI SDK sends them: the files, then the text. */
export function userMessage(sent: Pick<Message, "id" | "createdAt" | "sender" | "inboxId" | "viaChat" | "fromAgent" | "app"> & { typed: string; files: FileUIPart[] }): Message {
  const { typed: text, files, ...source } = sent;
  const parts = [...files, ...(text ? [{ type: "text" as const, text }] : [])];
  return { ...source, role: "user", text, ...(files.length > 0 && { parts }) };
}

/** A model ID a chat can keep (main/ai.ts isModel). */
const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/** The optimistic and saved versions of a new chat share its model settings, visibility, priority, status and recurring task. */
export const givenOf = (
  input: CreateThreadInput,
  inProject: boolean,
): Pick<Thread, "model" | "effort" | "fast" | "autoApprove" | "visibility" | "priority" | "recurringId" | "doneAt" | "canceledAt" | "todo" | "shelved"> => ({
  ...(isModel(input.model) && { model: input.model }),
  ...(input.effort && { effort: input.effort }),
  ...(input.fast && { fast: true }),
  ...(typeof input.autoApprove === "boolean" && { autoApprove: input.autoApprove }),
  ...(inProject && input.visibility && { visibility: input.visibility }),
  ...(input.priority && { priority: input.priority }),
  ...(input.status && placedAt(input.status, Date.now(), false)),
  ...(input.recurringId ? { recurringId: input.recurringId } : {}),
});
