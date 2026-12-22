import { useSyncExternalStore } from "react";
import type * as Chat from "./chat";
import { chatFamily, chatTitle, givenOf, isAgentTab, namedAfter, savedFiles, userMessage } from "../shared/newChat";
import { newSettings } from "../shared/chatSettings";
import { NO_PROJECT, type AiSettings, type AppState, type ChatMode, type CreateThreadInput, type Thread } from "../shared/types";

/**
 * The chats being made (a task sent, its worktree being made; an agent or a side chat added): each shown at once, whole, as
 * it'll be saved (shared/newChat.ts), until the state has it. What's asked of one (its reply too) waits in the main process
 * till it's saved (Store's `makes`). And the worktrees being deleted (a task, its branches; an agent's branch): gone at once,
 * their chats too, while their folders are deleted.
 */
type Deletion = { paths: string[] } | { chat: string };
export interface InFlight {
  making: readonly Thread[];
  deleting: readonly Deletion[];
}
let current: InFlight = { making: [], deleting: [] };
/** Whether each chat being made, or that couldn't be, was made, once that's settled. */
const outcomes = new Map<string, Promise<boolean>>();
const listeners = new Set<() => void>();

function publish(next: Partial<InFlight>) {
  current = { ...current, ...next };
  for (const listener of listeners) listener();
}

/** `chat` shown as it's being made; the function returned, called once it's made (the state then has it) or it failed. */
export function startMaking(chat: Thread): (made: boolean) => void {
  let settle: (made: boolean) => void = () => {};
  outcomes.set(chat.id, new Promise((resolve) => (settle = resolve)));
  publish({ making: [...current.making, chat] });
  return (made) => {
    settle(made);
    if (made) outcomes.delete(chat.id);
    publish({ making: current.making.filter((t) => t !== chat) });
  };
}

/** Hide a chat by its stable ID, never by the task's folder it borrows while its own is made.
 * Keep each operation's mask until it settles, even if a second one overlaps it. */
export function startDeleting(target: Deletion): () => void {
  publish({ deleting: [...current.deleting, target] });
  return () => publish({ deleting: current.deleting.filter((d) => d !== target) });
}

/** Whether chat `id` was made, once that's settled: at once for one that wasn't being made. */
export const whenMade = (id: string): Promise<boolean> => outcomes.get(id) ?? Promise.resolve(true);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The chats being made and the worktrees being deleted, drawn again as they change. */
export const useMaking = (): InFlight => useSyncExternalStore(subscribe, () => current);

/** The chats' code (chat.ts), loaded once the window's idle, so a chat made starts its reply in the frame it shows. */
let chats: typeof Chat | null = null;
const loadChats = () => import("./chat").then((loaded) => (chats = loaded));
requestIdleCallback(() => void loadChats());

/** Asks for `chat`'s reply: with its page, in the same frame (its code first, if it isn't loaded yet). */
export function startReply(chat: Thread): void {
  const reply = (loaded: typeof Chat) => void loaded.chatFor(chat).regenerate();
  if (chats) reply(chats);
  else void loadChats().then(reply);
}

/** The state, with the chats being made that it doesn't have yet, and without the worktrees being deleted (or their chats). */
export function withMaking(state: AppState, { making, deleting }: InFlight): AppState {
  const missing = making.filter((chat) => !state.threads.some((t) => t.id === chat.id));
  if (missing.length === 0 && deleting.length === 0) return state;
  const threads = [...state.threads, ...missing];
  if (!deleting.length) return { ...state, threads };
  const paths = new Set(deleting.flatMap((d) => "paths" in d ? d.paths : []));
  const chats = new Set(deleting.flatMap((d) => "chat" in d ? chatFamily(threads, d.chat) : []));
  const projects = paths.size ? state.projects.map((p) => ({ ...p, worktrees: p.worktrees.filter((w) => !paths.has(w.path)), archived: p.archived.filter((w) => !paths.has(w.path)) })) : state.projects;
  return { ...state, projects, threads: threads.filter((t) => !chats.has(t.id) && !(t.worktreePath && paths.has(t.worktreePath))) };
}

/** Who a chat made now is made by, and on which computer, as the main process says (chatOrigin). */
type Origin = Pick<Thread, "creator" | "deviceId">;

/**
 * A task sent from a box, as the main process will save it (main/threads.ts saveChat), its message by the ID it's saved by,
 * its worktree, if it's to have one of its own, yet to be made. Thrown, as there, for what it can't be: nothing typed, or an
 * item that isn't there.
 */
export function taskBeingMade(state: AppState, input: CreateThreadInput & { id: string; messageId: string; mode: ChatMode }, origin: Origin | undefined): Thread {
  const files = savedFiles(input.files);
  const text = input.text.trim();
  if (!text && files.length === 0) throw new Error("Message is empty.");
  const given = input.title?.trim() ?? "";
  const projectId = input.projectId ?? NO_PROJECT;
  const project = state.projects.find((p) => p.id === projectId);
  const { currentTeam } = state.cloud;
  const now = Date.now();
  const worktree = project?.worktrees.find((w) => w.path === input.worktreePath);
  const mode = project?.git && worktree && isAgentTab(state.threads, worktree.path, worktree.task) ? "chat" : input.mode;
  const message = userMessage({ id: input.messageId, typed: text, files, createdAt: now }, [], mode);
  return {
    id: input.id,
    projectId,
    worktreePath: input.worktreePath,
    worktreeLabel: worktree?.label ?? "",
    title: chatTitle(given, namedAfter(text, files)),
    createdAt: now,
    updatedAt: now,
    ...givenOf(input, !!project),
    mode,
    ...origin,
    ...(currentTeam && { teamId: currentTeam }),
    messages: [given ? { ...message, title: given } : message],
    making: true,
  };
}

/**
 * A task's new agent, as the main process will save it (main/threads.ts saveAgent): a plain chat beside its own, `manager`,
 * Agent N among the task's agents (its branches' too), its origin's, in Chat mode, with the
 * latest settings a task's chats start with (`ai`'s). Shown in the task's worktree till its own branch is made.
 */
export function agentBeingMade(state: AppState, manager: Thread, id: string, { origin, ai }: { origin: Origin | undefined; ai: AiSettings | undefined }): Thread {
  const { projectId, worktreePath, worktreeLabel } = manager;
  const branches = new Set(state.projects.find((p) => p.id === projectId)?.worktrees.filter((w) => w.task === worktreePath).map((w) => w.path));
  const ofTask = (t: Thread) => (worktreePath === null ? t.taskId === manager.id : t.worktreePath === worktreePath || (t.worktreePath !== null && branches.has(t.worktreePath)));
  const inTask = state.threads.filter((t) => !t.archivedAt && ofTask(t));
  const teamId = manager.teamId ?? state.cloud.currentTeam;
  const now = Date.now();
  return {
    id,
    projectId,
    worktreePath,
    worktreeLabel,
    ...(worktreePath === null && { taskId: manager.id }),
    title: `Agent ${inTask.filter((t) => t.role === "agent").length + 1}`,
    createdAt: now,
    updatedAt: now,
    ...(ai && newSettings(ai, "main")),
    mode: "chat",
    role: "agent",
    ...origin,
    ...(teamId && { teamId }),
    messages: [],
    making: true,
  };
}

/**
 * A side chat (docs/design.md, A side chat), as the main process will save it (main/threads.ts saveSideChat): a plain chat in
 * the column beside `chat`, in its worktree, with the latest settings a side chat starts with (`ai`'s), Side Chat N among its
 * side chats.
 */
export function sideChatBeingMade(state: AppState, chat: Thread, id: string, { origin, ai }: { origin: Origin | undefined; ai: AiSettings | undefined }): Thread {
  const { projectId, worktreePath, worktreeLabel } = chat;
  const others = state.threads.filter((t) => t.sideOf === chat.id && !t.archivedAt);
  const teamId = chat.teamId ?? state.cloud.currentTeam;
  const now = Date.now();
  return {
    id,
    projectId,
    worktreePath,
    worktreeLabel,
    title: `Side Chat ${others.length + 1}`,
    createdAt: now,
    updatedAt: now,
    ...(ai && newSettings(ai, "side")),
    mode: "chat",
    role: "side",
    sideOf: chat.id,
    ...origin,
    ...(teamId && { teamId }),
    messages: [],
    making: true,
  };
}
