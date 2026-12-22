import type { FileUIPart } from "ai";
import { sentText } from "./spec";
import type { Attachment, ChatMode, CreateThreadInput, Message, Thread } from "./types";

// A new chat as it's saved, the window's and the main process's alike: the window shows one being made as it will be.

/** Only a task's own chat can run the Spec protocol, even if an older agent inherited its parent's mode. */
export function isSpecTask(thread: Pick<Thread, "mode" | "role" | "parentId" | "taskId" | "sideOf" | "reviewRun" | "reviewFor">): boolean {
  return thread.mode === "spec" && !thread.role && !thread.parentId && !thread.taskId && !thread.sideOf && !thread.reviewRun && !thread.reviewFor;
}

/** A repository worktree's first open chat is its task. Further chats and chats on its branches are agent tabs. */
export function isAgentTab(threads: Thread[], worktree: string, task: string | undefined): boolean {
  return !!task || threads.some((t) => t.worktreePath === worktree && !t.archivedAt && !t.role && !t.reviewRun);
}

/** What goes with an archived or deleted chat: agents linked to its task, its child agents (including
 * background agents) and theirs, and their side chats. The window hides the same chats that main removes. */
export function chatFamily(threads: Thread[], threadId: string): string[] {
  const ids = new Set([threadId, ...threads.filter((t) => t.taskId === threadId).map((t) => t.id)]);
  // Iteration also reaches children added along the way.
  for (const id of ids) for (const t of threads) if (t.parentId === id) ids.add(t.id);
  return [...ids, ...threads.filter((t) => t.sideOf !== undefined && ids.has(t.sideOf)).map((t) => t.id)];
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
export function userMessage(sent: Pick<Message, "id" | "createdAt" | "sender" | "inboxId" | "app"> & { typed: string; files: FileUIPart[] }, messages: { role: string; text: string }[], mode: ChatMode | undefined): Message {
  const { typed, files, ...source } = sent;
  const text = mode === "spec" ? sentText(typed, messages, source.inboxId !== undefined) : typed;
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
 * The optimistic and saved versions of a new chat share its model settings, visibility, priority and recurring task.
 * The main process picks Chat or Spec (threads.ts worktreeFor).
 */
export const givenOf = (
  input: CreateThreadInput,
  inProject: boolean,
): Pick<Thread, "model" | "effort" | "fast" | "autoApprove" | "visibility" | "priority" | "recurringId"> => ({
  ...(isModel(input.model) && { model: input.model }),
  ...(input.effort && { effort: input.effort }),
  ...(input.fast && { fast: true }),
  ...(typeof input.autoApprove === "boolean" && { autoApprove: input.autoApprove }),
  ...(inProject && input.visibility && { visibility: input.visibility }),
  ...(input.priority && { priority: input.priority }),
  ...(input.recurringId ? { recurringId: input.recurringId } : {}),
});
