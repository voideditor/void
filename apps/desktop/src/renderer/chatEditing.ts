import type { FileUIPart, UIMessage } from "ai";
import { useMemo } from "react";
import { RESUME_WORDS, savedLog, withStopped } from "../shared/messages";
import { localInput, putBackOf } from "../shared/newChat";
import type { ThreadInfo } from "../shared/threadInfo";
import { ownsSession, type AppState, type Message, type Thread } from "../shared/types";
import { api } from "./api";
import { showAs, stopReply } from "./chat";
import type { useDraft } from "./chatDraft";
import { openProject } from "./openProjects";
import { queryClient, sendQueued, stateKey, updateState, useStableCallbacks } from "./queries";
import { taskRootOf } from "./shell";
import type { Resetting } from "./UserBubble";

/** Sending to a session (including one of its agents) only expands its project if the session is mine. */
export function openChatProject(chat: Pick<Thread, "id" | "projectId">) {
  const state = queryClient.getQueryData<AppState>(stateKey);
  const info = state?.threads.find((t) => t.id === chat.id);
  if (state && info && ownsSession(taskRootOf(state, info), state.accountId)) openProject(chat.projectId);
}

/** A message the user typed, with words (not an agent's report, a command's output, or files sent alone): one to reset to. */
function typed(m: Message): boolean {
  return m.role === "user" && localInput(m) && m.text.trim() !== "";
}

/**
 * What a reset put back in a chat's input box, by chat: taken out again by its Undo reset, where the box still starts with it;
 * and what it took out of the chat (`previous`, `stopped`), shown back by its Undo reset before the main process has the reset.
 */
const putBack = new Map<string, { text: string; files: FileUIPart[]; previous: Message[]; stopped?: Thread["stopped"] }>();

const withoutStop = ({ stopped: _, ...info }: ThreadInfo): ThreadInfo => info;

/**
 * The page's state as a reset to the message `at` leaves the chat `id` (main/edits.ts resetChat): it and all after it taken out,
 * the user's own queued messages (`taken`) too, no longer stopped; its reply going, ended so (AppState.stopping).
 */
const resetShown = (id: string, at: number, taken: ReadonlySet<string>) => (s: AppState): AppState => {
  const held = s.messages?.[id];
  if (!held) return s;
  const { steers: all = [], ...rest } = held;
  const steers = all.filter((x) => !taken.has(x.id));
  return {
    ...s,
    stopping: s.replying.includes(id) && !s.stopping.includes(id) ? [...s.stopping, id] : s.stopping,
    threads: s.threads.map((t) => (t.id === id ? { ...withoutStop(t), reset: { previous: t.reset?.at === at ? t.reset.previous : [], at }, steering: steers.length > 0 } : t)),
    messages: { ...s.messages, [id]: { ...rest, messages: rest.messages.slice(0, at), ...(steers.length > 0 && { steers }) } },
  };
};

/** The page's state as an Undo reset leaves the chat `id`: what its reset took out (`previous`) back, stopped as it was. */
const undoShown = (id: string, previous: Message[], stopped: Thread["stopped"]) => (s: AppState): AppState => {
  const held = s.messages?.[id];
  const info = s.threads.find((t) => t.id === id);
  if (!held || !info?.reset || held.messages.length !== info.reset.at) return s;
  const { reset, ...rest } = info;
  const back = reset.previous.length > 0 ? reset : { previous, stopped };
  return {
    ...s,
    threads: s.threads.map((t) => (t.id === id ? { ...rest, ...(back.stopped && { stopped: back.stopped }) } : t)),
    messages: { ...s.messages, [id]: { ...held, messages: [...held.messages, ...back.previous] } },
  };
};

/** Messages a reset took out as the page had them: the reply last in them, if going, ended Stopped as it's saved. */
const asStopped = (messages: Message[]): Message[] => messages.map((m, i) => {
  if (i < messages.length - 1 || m.role !== "assistant" || !m.parts) return m;
  const [shown] = savedLog([m]);
  return shown ? { ...m, parts: withStopped(shown).parts } : m;
});

/**
 * A chat's messages reset to (docs/design.md, Resetting to a message; the user's calls, Dec 23): the chat back to before one, it
 * and all after it taken out, its words and files back in the input box above what's typed, the worktree's files as they are.
 * An older edit's Undo edit as it was. None for one only to read (archived).
 */
export function useChatReset(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>) {
  return { resetting: useResetting(thread, readOnly, draft), undoReset: useUndoReset(thread, readOnly, draft) };
}

function useResetting(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>): Resetting | null {
  // Shown at once (the user's call, Dec 23: "stops and their subsequent behavior should appear to happen instantly"), as the main
  // process will leave it, while it stops the reply going, its agent ending its turn, and saves it: what's sent meanwhile goes
  // after it (inTurn).
  const reset = async (id: string) => {
    openChatProject(thread);
    const at = thread.messages.findIndex((m) => m.id === id);
    const message = thread.messages[at];
    if (!message) throw new Error("That message is gone.");
    const queued = (thread.steers ?? []).filter(localInput);
    const { text, files } = putBackOf(message, queued);
    const going = queryClient.getQueryData<AppState>(stateKey)?.replying.includes(thread.id);
    const stopped = thread.stopped ?? (going ? { at: Date.now(), by: "you" as const } : undefined);
    putBack.set(thread.id, { text, files, previous: asStopped(thread.messages.slice(at)), ...(stopped && { stopped }) });
    draft.restoreInput(text, files);
    try {
      await updateState(() => draft.inTurn(() => api.resetChat(thread.id, id)).then((made) => made.state), resetShown(thread.id, at, new Set(queued.map((s) => s.id))));
    } catch (err) {
      putBack.delete(thread.id);
      draft.takeOut(text, files);
      throw err;
    }
  };
  const undoEdit = (id: string) => updateState(() => api.undoEdit(thread.id, id));
  const stable = useStableCallbacks({ reset, undoEdit });
  return useMemo(() => {
    if (readOnly) return null;
    const mine = thread.messages.filter(typed);
    const ids = new Set(mine.map((m) => m.id));
    const last = mine.at(-1);
    return { can: (id) => ids.has(id), ...stable, undoableEdit: last?.edit ? last.id : null };
  }, [thread.messages, readOnly, stable]);
}

/**
 * Stop (the user's call, Dec 23: "if it's the only message in the turn nothing in queue or sent then pressing stop buttpn should
 * count as if I pressed reset button on that message I sent"): the turn's one message the user's, nothing sent into it or queued
 * since, the chat's reset to it, its words back in the box, Undo reset there. Else, or with nothing to reset with, Stop as ever.
 */
export function stopOrReset(thread: Thread, messages: UIMessage[], resetting: Resetting | null): void {
  // A chat's first message is one too: Stop then leaves it empty, till its Undo reset. Resume's words aren't the user's to have
  // back in the box: Stop after Resume stops, Resume there again.
  const last = thread.messages.at(-1);
  const before = thread.messages.at(-2);
  const live = messages.at(-1);
  const steers = thread.steers ?? [];
  const lone = steers.length === 0 && last?.role === "user" && localInput(last) && last.text !== RESUME_WORDS && before?.role !== "user"
    && !(live?.role === "assistant" && live.parts.some((p) => p.type === "steering-message"));
  const queued = steers.filter((s) => localInput(s) && s.queue && !s.sending).map((s) => s.id);
  if (lone && resetting) void resetting.reset(last.id).catch(() => stopReply(thread.id));
  // With the user's messages queued, and none being sent (the reply already stopping for them, which Stop halts): they all go
  // now, as their queues' sends would, the reply stopping for them, answered next; never its Stop then their send.
  else if (queued.length > 0 && !steers.some((s) => s.sending)) void sendQueued(thread.id, queued).catch(() => stopReply(thread.id));
  else stopReply(thread.id);
}

/** The chat's Undo reset, while its last reset can be undone (nothing added since): what it put in the box taken out again. */
function useUndoReset(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>): (() => Promise<void>) | null {
  // Shown at once, as the reset is (useResetting), after it in turn.
  const undo = async () => {
    const put = putBack.get(thread.id);
    putBack.delete(thread.id);
    if (put) draft.takeOut(put.text, put.files);
    const back = thread.reset?.previous.length ? thread.reset : { previous: put?.previous ?? [], stopped: put?.stopped };
    showAs({ ...thread, messages: [...thread.messages, ...back.previous] });
    try {
      await updateState(() => draft.inTurn(() => api.undoReset(thread.id)), undoShown(thread.id, back.previous, back.stopped));
    } catch (err) {
      if (put) putBack.set(thread.id, put);
      if (put) draft.restoreInput(put.text, put.files);
      throw err;
    }
  };
  const stable = useStableCallbacks({ undo });
  return !readOnly && thread.reset && thread.messages.length === thread.reset.at ? stable.undo : null;
}
