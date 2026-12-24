import { useSyncExternalStore } from "react";
import type * as Chat from "./chat";
import { branchName, chatFamily, chatTitle, givenOf, namedAfter, namesOf, NEW_TAB, savedFiles, userMessage } from "../shared/newChat";
import { newSettings } from "../shared/chatSettings";
import { sessionAt } from "../shared/sessions";
import { listed } from "../shared/threadInfo";
import { NO_PROJECT, type AiSettings, type AppState, type ChatMessages, type CreateThreadInput, type Project, type Thread, type ThreadHead, type ThreadInfo } from "../shared/types";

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
/** The chats being made and the worktrees being deleted, now. */
export const makingNow = (): InFlight => current;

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

/** Each chat being made as it's listed, and its messages: the same objects while it's made, so what shows it doesn't draw again. */
const madeAs = new WeakMap<Thread, { info: ThreadInfo; messages: ChatMessages }>();
function madeOf(chat: Thread) {
  let made = madeAs.get(chat);
  if (!made) madeAs.set(chat, (made = { info: listed(chat), messages: { version: 0, messages: chat.messages } }));
  return made;
}

/**
 * A chat's messages as the page shows them (withMaking): the state's, or, while it's being made, those it's made with. What
 * changes them at once (a reset, a send) changes those of a chat being made too.
 */
export function heldMessages(state: Pick<AppState, "messages">, id: string): ChatMessages | undefined {
  const made = current.making.find((chat) => chat.id === id);
  return state.messages?.[id] ?? (made && madeOf(made).messages);
}

/**
 * The state, with the chats being made that it doesn't have yet (their messages too, till the page holds those it's sent:
 * chatMessages.ts), and without the worktrees being deleted (or their chats). Its account, the one they're made by, as it'll
 * be (accountOf).
 */
export function withMaking(state: AppState, { making, deleting }: InFlight): AppState {
  const missing = making.filter((chat) => !state.threads.some((t) => t.id === chat.id));
  const unsent = making.filter((chat) => !state.messages?.[chat.id]);
  if (missing.length === 0 && unsent.length === 0 && deleting.length === 0) return state;
  const threads = [...state.threads, ...missing.map((chat) => madeOf(chat).info)];
  const messages = unsent.length > 0 ? { ...state.messages, ...Object.fromEntries(unsent.map((chat) => [chat.id, madeOf(chat).messages])) } : state.messages;
  const accountId = accountOf(state, making);
  const next = { ...state, threads, ...(messages && { messages }), ...(accountId && { accountId }) };
  return deleting.length ? withoutDeleting(next, deleting) : next;
}

function withoutDeleting(state: AppState, deleting: readonly Deletion[]): AppState {
  const paths = new Set(deleting.flatMap((d) => "paths" in d ? d.paths : []));
  const chats = new Set(deleting.flatMap((d) => "chat" in d ? chatFamily(state.threads, d.chat) : []));
  const projects = paths.size ? state.projects.map((p) => ({ ...p, worktrees: p.worktrees.filter((w) => !paths.has(w.path)), archived: p.archived.filter((w) => !paths.has(w.path)) })) : state.projects;
  const threads = state.threads.filter((t) => !chats.has(t.id) && !(t.worktreePath && paths.has(t.worktreePath)));
  const closedBackgroundAgents = state.closedBackgroundAgents.filter((t) => !chats.has(t.id));
  return { ...state, projects, threads, closedBackgroundAgents };
}

/**
 * The account signed in, as the state will name it once `chats` (being made) are saved: it names it only once a chat with a
 * maker's saved (main/state.ts), and a chat names its maker, that account, as it's made (chatOrigin). Named now, a chat being
 * made is its maker's from its first frame (ownsSession), as it'll be: never a teammate's till it's saved, its row in the
 * sidebar, picked out, coming then.
 */
export const accountOf = (state: Pick<AppState, "accountId">, chats: readonly Pick<Thread, "creator">[]): string | undefined => state.accountId ?? chats.find((chat) => chat.creator)?.creator?.id;

/** Who a chat made now is made by, and on which computer, as the main process says (chatOrigin). */
type Origin = Pick<Thread, "creator" | "deviceId">;

/**
 * Where a task sent from a box is to work: the worktree picked, in a repository a tab of the session working there, if one
 * does (shared/sessions.ts sessionAt); or a new one of its own, yet to be made, on the branch it'll be made on
 * (shared/newChat.ts branchName, of this chat's ID), so its chat names it from its first frame (target.ts chatRepo).
 */
function placeBeingMade(state: AppState, input: CreateThreadInput & { id: string }, project: Project | undefined, named: string): Pick<Thread, "taskId" | "worktreePath" | "worktreeLabel"> {
  const { worktreePath } = input;
  if (worktreePath === null) return { worktreePath, worktreeLabel: project?.git && project.branch ? branchName(named, input.id) : "" };
  const worktree = project?.worktrees.find((w) => w.path === worktreePath);
  const joins = worktree && project?.git ? sessionAt(state.threads, worktree.path) : null;
  return { ...(joins && { taskId: joins }), worktreePath, worktreeLabel: worktree?.label ?? "" };
}

/**
 * A task sent from a box, as the main process will save it (main/threads.ts saveChat), its message by the ID it's saved by,
 * where it's to work (placeBeingMade).
 */
export function taskBeingMade(state: AppState, input: CreateThreadInput & { id: string; messageId: string }, origin: Origin | undefined): Thread {
  const files = savedFiles(input.files);
  const text = input.text.trim();
  if (!text && files.length === 0) throw new Error("Message is empty.");
  const given = input.title?.trim() ?? "";
  const projectId = input.projectId ?? NO_PROJECT;
  const project = state.projects.find((p) => p.id === projectId);
  const { currentTeam } = state.cloud;
  const now = Date.now();
  const message = userMessage({ id: input.messageId, typed: text, files, createdAt: now });
  return {
    id: input.id,
    projectId,
    ...placeBeingMade(state, input, project, namesOf(input, text, files).branch),
    title: chatTitle(given, namedAfter(text, files)),
    createdAt: now,
    updatedAt: now,
    ...givenOf(input, !!project),
    ...origin,
    ...(currentTeam && { teamId: currentTeam }),
    messages: [given ? { ...message, title: given } : message],
    making: true,
  };
}

/**
 * A session's new tab, as the main process will save it (main/threads.ts saveAgent): a plain chat linked to its own, `manager`
 * (`taskId`), New session till its first message names it, with the latest settings a task's chats start with (`ai`'s).
 * Shown where its session's own chat works till its own branch is made.
 */
export function agentBeingMade(state: AppState, manager: ThreadHead, id: string, { origin, ai }: { origin: Origin | undefined; ai: AiSettings | undefined }): Thread {
  const { projectId, worktreePath, worktreeLabel } = manager;
  const teamId = manager.teamId ?? state.cloud.currentTeam;
  const now = Date.now();
  return {
    id,
    projectId,
    worktreePath,
    worktreeLabel,
    taskId: manager.id,
    // As the main process names it (saveAgent), so it's never renamed as it's saved.
    title: NEW_TAB,
    createdAt: now,
    updatedAt: now,
    ...(ai && newSettings(ai, "main")),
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
export function sideChatBeingMade(state: AppState, chat: ThreadHead, id: string, { origin, ai }: { origin: Origin | undefined; ai: AiSettings | undefined }): Thread {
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
    role: "side",
    sideOf: chat.id,
    ...origin,
    ...(teamId && { teamId }),
    messages: [],
    making: true,
  };
}
