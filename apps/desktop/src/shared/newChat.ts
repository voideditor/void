import type { FileUIPart, UIMessage } from "ai";
import { placedAt } from "./kanban";
import type { Attachment, CreateThreadInput, Message, Steer, Thread, ThreadHead, UserRequest } from "./types";

// A new chat as it's saved, the window's and the main process's alike: the window shows one being made as it will be.

/** Only adjacent inputs typed here can be one message. Never fold an incoming message or report into the user's words. */
export const localInput = (m: Steer | Message) => !m.app && !m.inboxId && !m.viaChat && !m.fromAgent;

/**
 * What a reset to `message` puts back in the input box (main/edits.ts resetChat; shown at once, renderer/chatEditing.ts): its
 * words and files, then those of the user's own messages still queued (`steers`, of all queued).
 */
export function putBackOf(message: Message, steers: Steer[] = []): { text: string; files: FileUIPart[] } {
  const queued = steers.filter(localInput);
  const files = (message.parts ?? []).filter((part): part is FileUIPart => part.type === "file");
  return { text: [message.text, ...queued.map((s) => s.text)].filter(Boolean).join("\n\n"), files: [...files, ...queued.flatMap((s) => s.files ?? [])] };
}

/** A chat's requests a message the user sends puts away, skipped (main/requests.ts questionsAtSend): the agent was waiting on them. */
export const PUT_AWAY_BY_A_MESSAGE: ReadonlySet<UserRequest["kind"]> = new Set(["questions", "message", "plugin", "session", "merge"]);

export const joinedText = (first: string, next: string) => [first, next].filter(Boolean).join("\n");

/** Each message waits as a steer of its own, never joined to the one before it (the user's call, Dec 23: "messages should be indepedent and not concatenated"). */
export function queueSteer(queue: Steer[], next: Steer): Steer[] {
  return [...queue, next];
}

/**
 * The user's own queued messages (`ids`) sent now, all at once (Steer.atOnce): as the window shows them from the frame it's
 * asked, and as they're saved. In the order they're shown waiting, the send-now queue's before the later one's.
 */
export function sendingAtOnce(steers: Steer[], ids: ReadonlySet<string>): Steer[] {
  const asShown = [...steers.filter((s) => s.queue !== "later"), ...steers.filter((s) => s.queue === "later")];
  return asShown.map((s) => (ids.has(s.id) && localInput(s) ? { ...s, queue: "now", sending: true, atOnce: true } : s));
}

/** A prompt is still replaceable during Thinking, but never once the model has spoken, called a tool or taken more input. */
export function unansweredPrompt(thread: Thread, live?: UIMessage | null): Message | undefined {
  const last = thread.messages.at(-1);
  if (last?.role !== "user" || !localInput(last) || last.inheritedFromFork || last.summary || thread.steers?.length) return;
  if (live?.role === "assistant" && live.parts.some((p) => p.type !== "step-start" && p.type !== "reasoning" && !(p.type === "text" && !p.text))) return;
  return last;
}

/** Preserve the prompt's title, checkpoint and any Undo edit history. */
export function extendPrompt(first: Message, next: Steer): Message {
  const { parts, ...original } = first;
  const files = [...(parts ?? []).filter((p) => p.type === "file"), ...(next.files ?? [])];
  return { ...original, ...userMessage({ id: next.id, createdAt: next.createdAt, typed: joinedText(first.text, next.text), files }) };
}

/** What goes with an archived or deleted chat: the agents under it (background agents too) and theirs, at any depth, and
 * their side chats. The window hides the same chats that main removes. */
export function chatFamily(threads: readonly ThreadHead[], threadId: string): string[] {
  const ids = new Set([threadId]);
  // Iteration also reaches children added along the way, including agents called from a side chat.
  for (const id of ids) for (const t of threads) if (t.parentId === id || t.sideOf === id) ids.add(t.id);
  return [...ids];
}

/**
 * A new tab's name till its first message names it (main/threads.ts saveAgent, as the page draws it at once: renderer/making.ts;
 * the user's call, Dec 22: tabs "all get the name of their session", never Agent 1), as a session has its first line till
 * the model names it.
 */
export const NEW_TAB = "New session";

/**
 * A session's tabs' order after its own, the main process's and the page's alike (`tabOrder`): where the user dragged each
 * (its place, 0 on), one that joined from elsewhere when it joined, any other when it was made; those level, by age.
 */
export const byTabOrder = (a: Pick<ThreadHead, "createdAt" | "tabOrder">, b: Pick<ThreadHead, "createdAt" | "tabOrder">): number =>
  (a.tabOrder ?? a.createdAt) - (b.tabOrder ?? b.createdAt) || a.createdAt - b.createdAt;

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

/**
 * A new worktree's branch, of what it's named after: e.g. "Fix the login bug" -> "fix-the-login-bug-3f9a", its four hex digits
 * random, or a new task's chat's ID's first four (`id`, random as well). Here, so the page names a new task's branch from its
 * chat's first frame (renderer/making.ts), the one the main process then makes its worktree on (main/threads.ts).
 */
export function branchName(text: string, id?: string): string {
  const words = text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5);
  const slug = words.join("-").slice(0, 40).replace(/-+$/, "");
  const hex = id?.replaceAll("-", "").slice(0, 4).toLowerCase() ?? [...crypto.getRandomValues(new Uint8Array(2))].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${slug || "worktree"}-${hex}`;
}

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
export function userMessage(sent: Pick<Message, "id" | "createdAt" | "sender" | "inboxId" | "viaChat" | "fromAgent" | "app" | "quiet" | "title"> & { typed: string; files: FileUIPart[] }): Message {
  const { typed: text, files, ...source } = sent;
  const parts = [...files, ...(text ? [{ type: "text" as const, text }] : [])];
  return { ...source, role: "user", text, ...(files.length > 0 && { parts }) };
}

/** A model ID a chat can keep (main/ai.ts isModel). */
const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/** The optimistic and saved versions of a new chat share its model settings, visibility, priority, status, recurring task and bot. */
export const givenOf = (
  input: CreateThreadInput,
  inProject: boolean,
): Pick<Thread, "model" | "effort" | "fast" | "autoApprove" | "visibility" | "priority" | "recurringId" | "botId" | "doneAt" | "canceledAt" | "todo" | "shelved"> => ({
  ...(isModel(input.model) && { model: input.model }),
  ...(input.effort && { effort: input.effort }),
  ...(input.fast && { fast: true }),
  ...(typeof input.autoApprove === "boolean" && { autoApprove: input.autoApprove }),
  ...(inProject && input.visibility && { visibility: input.visibility }),
  ...(input.priority && { priority: input.priority }),
  ...(input.status && placedAt(input.status, Date.now(), false)),
  ...(input.recurringId ? { recurringId: input.recurringId } : {}),
  ...(input.botId ? { botId: input.botId } : {}),
});
