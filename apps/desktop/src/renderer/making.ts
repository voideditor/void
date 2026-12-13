import { useSyncExternalStore } from "react";
import { chatTitle, givenOf, namedAfter, savedFiles, userMessage } from "../shared/newChat";
import { NO_PROJECT, type AppState, type CreateThreadInput, type Thread } from "../shared/types";

/**
 * The chats being made (a task sent, its worktree being made; an agent added): each shown at once, whole, as it'll be saved
 * (shared/newChat.ts), until the state has it. What's asked of one (its reply too) waits in the main process till it's
 * saved (Store's `makes`).
 */
let making: readonly Thread[] = [];
/** Whether each chat being made, or that couldn't be, was made, once that's settled. */
const outcomes = new Map<string, Promise<boolean>>();
const listeners = new Set<() => void>();

function publish(next: readonly Thread[]) {
  making = next;
  for (const listener of listeners) listener();
}

/** `chat` shown as it's being made; the function returned, called once it's made (the state then has it) or it failed. */
export function startMaking(chat: Thread): (made: boolean) => void {
  let settle: (made: boolean) => void = () => {};
  outcomes.set(chat.id, new Promise((resolve) => (settle = resolve)));
  publish([...making, chat]);
  return (made) => {
    settle(made);
    if (made) outcomes.delete(chat.id);
    publish(making.filter((t) => t !== chat));
  };
}

/** Whether chat `id` was made, once that's settled: at once for one that wasn't being made. */
export const whenMade = (id: string): Promise<boolean> => outcomes.get(id) ?? Promise.resolve(true);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The chats being made, drawn again as they change. */
export const useMaking = (): readonly Thread[] => useSyncExternalStore(subscribe, () => making);

/** The chats' code (chat.ts), loaded once the window's idle, so a chat made starts its reply in the frame it shows. */
let chats: typeof import("./chat") | null = null;
const loadChats = () => import("./chat").then((loaded) => (chats = loaded));
requestIdleCallback(() => void loadChats());

/** Asks for `chat`'s reply: with its page, in the same frame (its code first, if it isn't loaded yet). */
export function startReply(chat: Thread): void {
  const reply = (loaded: typeof import("./chat")) => void loaded.chatFor(chat).regenerate();
  if (chats) reply(chats);
  else void loadChats().then(reply);
}

/** The state, and the chats being made that it doesn't have yet. */
export function withMaking(state: AppState, chats: readonly Thread[]): AppState {
  const missing = chats.filter((chat) => !state.threads.some((t) => t.id === chat.id));
  return missing.length > 0 ? { ...state, threads: [...state.threads, ...missing] } : state;
}

/** Who a chat made now is made by, and on which computer, as the main process says (chatOrigin). */
type Origin = Pick<Thread, "creator" | "deviceId">;

/**
 * A task sent from a box, as the main process will save it (main/threads.ts saveChat), its worktree, if it's to have one
 * of its own, yet to be made. Thrown, as there, for what it can't be: nothing typed, or an item that isn't there.
 */
export function taskBeingMade(state: AppState, input: CreateThreadInput & { id: string }, origin: Origin | undefined): Thread {
  const files = savedFiles(input.files);
  const text = input.text.trim();
  if (!text && files.length === 0) throw new Error("Message is empty.");
  const given = input.title?.trim() ?? "";
  const projectId = input.projectId ?? NO_PROJECT;
  const project = state.projects.find((p) => p.id === projectId);
  const { currentTeam } = state.cloud;
  const now = Date.now();
  const message = userMessage({ id: crypto.randomUUID(), typed: text, files, createdAt: now }, []);
  return {
    id: input.id,
    projectId,
    worktreePath: input.worktreePath,
    worktreeLabel: project?.worktrees.find((w) => w.path === input.worktreePath)?.label ?? "",
    title: chatTitle(given, namedAfter(text, files)),
    createdAt: now,
    updatedAt: now,
    ...givenOf(input, !!project, input.worktreePath === null && input.start === false),
    ...origin,
    ...(currentTeam && { teamId: currentTeam }),
    messages: [given ? { ...message, title: given } : message],
    making: true,
  };
}

/** A task's new agent, as the main process will save it (main/threads.ts saveAgent): a plain chat beside its own, `manager`. */
export function agentBeingMade(state: AppState, manager: Thread, id: string, origin: Origin | undefined): Thread {
  const { projectId, worktreePath, worktreeLabel, model } = manager;
  const inTask = state.threads.filter((t) => !t.archivedAt && (worktreePath === null ? t.taskId === manager.id : t.worktreePath === worktreePath));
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
    ...(model !== undefined && { model }),
    mode: "legacy",
    role: "agent",
    ...origin,
    ...(teamId && { teamId }),
    messages: [],
    making: true,
  };
}
