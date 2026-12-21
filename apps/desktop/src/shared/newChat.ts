import type { FileUIPart } from "ai";
import { placedAt } from "./kanban";
import { sentText } from "./spec";
import type { Attachment, ChatMode, CreateThreadInput, Message, Steer, Thread, ThreadHead } from "./types";

// A new chat as it's saved, the window's and the main process's alike: the window shows one being made as it will be.

/** Reorder only the messages shown when dragging. Internal reports and new arrivals keep their places. */
export function orderedSteers(steers: Steer[], ids: string[]): Steer[] {
  const order = new Map(ids.map((id, i) => [id, i]));
  const shown = (s: Steer) => !s.app && order.has(s.id);
  const moved = steers.filter(shown).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  let next = 0;
  return steers.map((s) => shown(s) ? moved[next++] ?? s : s);
}

/** Only a task's own chat can run the Spec protocol, even if an older agent inherited its parent's mode. */
export function isSpecTask(thread: Pick<Thread, "mode" | "role" | "parentId" | "taskId" | "sideOf" | "reviewRun" | "reviewFor">): boolean {
  return thread.mode === "spec" && !thread.role && !thread.parentId && !thread.taskId && !thread.sideOf && !thread.reviewRun && !thread.reviewFor;
}

/** A repository worktree's first open chat is its task. Further chats and chats on its branches are agent tabs. */
export function isAgentTab(threads: readonly ThreadHead[], worktree: string, task: string | undefined): boolean {
  return !!task || threads.some((t) => t.worktreePath === worktree && !t.archivedAt && !t.role && !t.reviewRun);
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

/** The user's message as saved, numbered only for Spec (see sentText); with files, its parts as the AI SDK sends them: the files, then the text. */
export function userMessage(sent: Pick<Message, "id" | "createdAt" | "sender" | "inboxId" | "viaChat" | "fromAgent" | "app"> & { typed: string; files: FileUIPart[] }, messages: { role: string; text: string }[], mode: ChatMode | undefined): Message {
  const { typed, files, ...source } = sent;
  // Incoming messages can add a new item, never act on an existing one or impersonate an app report.
  const text = mode === "spec" && !source.fromAgent ? sentText(typed, messages, !!source.inboxId || !!source.viaChat) : typed;
  const parts = [...files, ...(text ? [{ type: "text" as const, text }] : [])];
  return { ...source, role: "user", text, ...(files.length > 0 && { parts }) };
}

/** Legacy hosts stored the mode on the first synced part, before task_chats.mode. */
export function syncedChatMode(first: unknown): ChatMode | undefined {
  if (!first || typeof first !== "object" || !("voidMode" in first)) return;
  const mode = first.voidMode;
  return mode === "spec" || mode === "chat" ? mode : undefined;
}

/** Old shared tasks have no mode marker. A numbered message alone also occurred in ordinary Chat. */
export const hasSpecTools = (messages: Message[]) => messages.some((m) =>
  m.parts?.some((p) => {
    if (["tool-item_status", "tool-tell_user", "tool-list_items"].includes(p.type)) return true;
    // Older hosts can now send display-only updates without a task_chats.mode field.
    if (p.type !== "text" || !("voidDisplay" in p)) return false;
    return p.voidDisplay === "note" || p.voidDisplay === "working" || p.voidDisplay === "done"
      || (p.voidDisplay === "question" && "voidItem" in p && typeof p.voidItem === "number");
  }),
);

/** Earlier versions numbered both kinds of chat. Strip the old wrapper only at migration or when forking a Spec into Chat. */
export function plainChatMessage(message: Message): Message {
  if (message.role !== "user") return message;
  const text = message.text.replace(/^\[(?:text )?\d+\](?: |$)/, "");
  if (text === message.text) return message;
  const parts = message.parts?.map((part) => part.type === "text" && part.text === message.text ? { ...part, text } : part);
  return { ...message, text, ...(parts && { parts }) };
}

/** A model ID a chat can keep (main/ai.ts isModel). */
const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/**
 * Settings shared by the optimistic and saved versions of a new chat: what it has only if it's given it: its model, its team
 * (a project's), priority, where it starts on its board (its Status: started all the same, shelved in Backlog or Todo) and
 * recurring task. Its mode (Chat or Spec) is the main process's to pick (threads.ts worktreeFor).
 */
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
