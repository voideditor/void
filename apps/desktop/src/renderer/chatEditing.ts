import type { FileUIPart, UIMessage } from "ai";
import { useLayoutEffect, useMemo, useRef } from "react";
import { cutOffOf, type CutOff } from "../shared/cutOff";
import { RESUME_WORDS, savedLog, withStopped } from "../shared/messages";
import { localInput, putBackOf } from "../shared/newChat";
import type { ThreadInfo } from "../shared/threadInfo";
import { ownsSession, type AppState, type Message, type Thread } from "../shared/types";
import { api } from "./api";
import { replyGoing, showAs, stopReply } from "./chat";
import type { useDraft } from "./chatDraft";
import { heldMessages } from "./making";
import { openProject } from "./openProjects";
import { queryClient, stateKey, updateState, useStableCallbacks } from "./queries";
import { sendQueued } from "./sendQueued";
import { taskRootOf } from "./shell";
import { shownIds } from "./Steers";
import type { Resetting } from "./UserBubble";

/** Sending to a session (including one of its agents) only expands its project if the session is mine, and so listed there. */
export function openChatProject(chat: Pick<Thread, "id" | "projectId">) {
  const state = queryClient.getQueryData<AppState>(stateKey);
  const info = state?.threads.find((t) => t.id === chat.id);
  const root = state && info && taskRootOf(state, info);
  if (root && ownsSession(root, state.accountId)) openProject(chat.projectId);
}

/** A message the user typed, with words (not an agent's report, a command's output, or files sent alone): one to reset to. */
function typed(m: Message): boolean {
  return m.role === "user" && localInput(m) && m.text.trim() !== "";
}

/**
 * What a reset put back in a chat's input box, by chat: taken out again by its Undo reset, where the box still starts with it;
 * and what it took out of the chat (`previous`, and how its last reply was cut off), shown back by its Undo reset before the main
 * process has the reset.
 */
const putBack = new Map<string, { text: string; files: FileUIPart[]; previous: Message[] } & CutOff>();

const withoutCutOff = ({ stopped: _, failed: _failed, ...info }: ThreadInfo): ThreadInfo => info;
/** Without its last reset (a new one's in its place), nor what a quit left it asking, which a reset stops (main/edits.ts). */
const withoutReset = ({ reset: _, asking: _asking, ...info }: ThreadInfo): ThreadInfo => info;

/**
 * The page's state as a reset to the message `at` leaves the chat `id` (main/edits.ts resetChat): it and all after it taken out,
 * the user's own queued messages (`taken`) too, no longer stopped; its reply going (`going`: as the page shows it, as Stop's
 * is), ended so (AppState.stopping); what a quit left it asking, asked no more, its box gone with the turn (main/keptAsks.ts).
 */
const resetShown = (id: string, at: number, taken: ReadonlySet<string>, { undoable, going }: { undoable: boolean; going: boolean }) => (s: AppState): AppState => {
  const held = heldMessages(s, id);
  if (!held) return s;
  const { steers: all = [], ...rest } = held;
  const steers = all.filter((x) => !taken.has(x.id));
  const asked = new Set(s.threads.find((t) => t.id === id)?.asking?.map((a) => a.request.id));
  return {
    ...s,
    stopping: going && !s.stopping.includes(id) ? [...s.stopping, id] : s.stopping,
    requests: asked.size > 0 ? s.requests.filter((r) => !asked.has(r.id)) : s.requests,
    threads: s.threads.map((t) => (t.id === id ? { ...withoutReset(withoutCutOff(t)), ...(undoable && { reset: { previous: t.reset?.at === at ? t.reset.previous : [], at } }), steering: steers.length > 0 } : t)),
    messages: { ...s.messages, [id]: { ...rest, messages: rest.messages.slice(0, at), ...(steers.length > 0 && { steers }) } },
  };
};

/** The page's state as an Undo reset leaves the chat `id`: what its reset took out (`previous`) back, cut off as it was. */
const undoShown = (id: string, { previous, ...cutOff }: { previous: Message[] } & CutOff) => (s: AppState): AppState => {
  const held = heldMessages(s, id);
  const info = s.threads.find((t) => t.id === id);
  if (!held || !info?.reset || held.messages.length !== info.reset.at) return s;
  const { reset, ...rest } = info;
  const back = reset.previous.length > 0 ? reset : { previous, ...cutOff };
  return {
    ...s,
    threads: s.threads.map((t) => (t.id === id ? { ...rest, ...cutOffOf(back) } : t)),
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
export function useChatReset(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>, end: { shown: number; toEnd: () => void }) {
  return { resetting: useResetting(thread, readOnly, draft), undoReset: useUndoAtEnd(useUndoReset(thread, readOnly, draft), end.shown, end.toEnd) };
}

function useResetting(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>): Resetting | null {
  // Shown at once (the user's call, Dec 23: "stops and their subsequent behavior should appear to happen instantly"), as the main
  // process will leave it, while it stops the reply going, its agent ending its turn, and saves it: what's sent meanwhile goes
  // after it (inTurn).
  const reset = async (id: string, undoable = true) => {
    openChatProject(thread);
    const at = thread.messages.findIndex((m) => m.id === id);
    const message = thread.messages[at];
    if (!message) throw new Error("That message is gone.");
    const queued = (thread.steers ?? []).filter(localInput);
    const { text, files } = putBackOf(message, queued);
    // Going as the page shows it (its stream here, or the app's say), as Stop has it (chat.ts stopReply); or still asking what a quit
    // left it asking, which the reset stops as it would that reply, stopped by the user for its Undo reset (main/edits.ts).
    const going = replyGoing(thread.id) || !!queryClient.getQueryData<AppState>(stateKey)?.replying.includes(thread.id) || !!thread.asking?.length;
    const stopped = thread.stopped ?? (going ? { at: Date.now(), by: "you" as const } : undefined);
    if (undoable) putBack.set(thread.id, { text, files, previous: asStopped(thread.messages.slice(at)), ...cutOffOf({ ...thread, ...(stopped && { stopped }) }) });
    else putBack.delete(thread.id);
    draft.restoreInput(text, files);
    try {
      await updateState(() => draft.inTurn(() => api.resetChat(thread.id, id, undoable)).then((made) => made.state), resetShown(thread.id, at, new Set(queued.map((s) => s.id)), { undoable, going }));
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

/** How soon after the turn's one message is sent Stop resets to it; later, it stops it (the user's call, Dec 23). */
const RESET_WITHIN_MS = 5000;

/**
 * Stop (the user's call, Dec 23: "if it's the only message in the turn nothing in queue or sent then pressing stop buttpn should
 * count as if I pressed reset button on that message I sent"): the turn's one message the user's, nothing sent into it or queued
 * since, sent 5 s ago at most ("shouldn't reset it if it's been running for more than 5 seconds"), the chat's reset to it, its
 * words back in the box, Undo reset there. Else, or with nothing to reset with, Stop as ever.
 */
export function stopOrReset(thread: Thread, messages: UIMessage[], resetting: Resetting | null): void {
  const steers = thread.steers ?? [];
  const lone = loneMessage(thread, messages);
  const had = unread(thread, messages).filter((id) => !stoppedFor.has(id));
  const waiting = [...steers.filter((s) => localInput(s) && s.queue).map((s) => s.id), ...had];
  if (lone && resetting) void resetting.reset(lone.id, false).catch(() => stopReply(thread.id));
  // With the user's messages queued, or sent and waiting for the agent's next step (a long command's end), and none sent now (what
  // the agent's doing already cut for them, which Stop halts): they all go now, as their Send now would have them, answered next;
  // never its Stop then their send.
  else if (waiting.length > 0 && !steers.some((s) => s.atOnce)) {
    for (const id of had) stoppedFor.add(id);
    void sendQueued(thread.id, waiting).catch(() => stopReply(thread.id));
  } else stopReply(thread.id);
}

/** Messages a Stop here has sent now, their agent having had them already: Stop again halts it (a queued one's says so: Steer.atOnce). */
const stoppedFor = new Set<string>();

/**
 * The user's messages sent as the reply goes that its agent has but hasn't read, as the page can tell: a call under way as each was
 * sent still is, and it reads them as its calls end (main/cli-agents/delivery.ts). One the reply doesn't have yet is waiting for that.
 */
function unread(thread: Thread, messages: UIMessage[]): string[] {
  const live = messages.at(-1);
  if (live?.role !== "assistant") return [];
  const call = live.parts.findIndex((p) => "toolCallId" in p && (p.state === "input-streaming" || p.state === "input-available"));
  if (call < 0) return [];
  const read = shownIds([...messages.slice(0, -1), { ...live, parts: live.parts.slice(0, call) }]);
  return thread.messages.filter((m) => m.steered && localInput(m) && !read.has(m.id)).map((m) => m.id);
}

/**
 * The turn's one message, the user's, nothing sent into it or queued since, sent 5 s ago at most: what Stop resets to. A chat's
 * first message is one too (Stop then leaves it empty, till its Undo reset). Resume's words aren't the user's to have back in
 * the box: Stop after Resume stops, Resume there again.
 */
function loneMessage(thread: Thread, messages: UIMessage[]): Message | null {
  const last = thread.messages.at(-1);
  if (thread.steers?.length || last?.role !== "user" || !localInput(last) || last.text === RESUME_WORDS) return null;
  if (thread.messages.at(-2)?.role === "user" || Date.now() - last.createdAt > RESET_WITHIN_MS) return null;
  const live = messages.at(-1);
  return live?.role === "assistant" && live.parts.some((p) => p.type === "steering-message") ? null : last;
}

/** The chat's Undo reset, while its last reset can be undone (nothing added since): what it put in the box taken out again. */
function useUndoReset(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>): (() => Promise<void>) | null {
  // Shown at once, as the reset is (useResetting), after it in turn.
  const undo = async () => {
    const put = putBack.get(thread.id);
    putBack.delete(thread.id);
    if (put) draft.takeOut(put.text, put.files);
    const back = thread.reset?.previous.length ? thread.reset : { previous: [], ...put };
    showAs({ ...thread, messages: [...thread.messages, ...back.previous] });
    try {
      await updateState(() => draft.inTurn(() => api.undoReset(thread.id)), undoShown(thread.id, back));
    } catch (err) {
      if (put) putBack.set(thread.id, put);
      if (put) draft.restoreInput(put.text, put.files);
      throw err;
    }
  };
  const stable = useStableCallbacks({ undo });
  return !readOnly && thread.reset && thread.messages.length === thread.reset.at ? stable.undo : null;
}

/**
 * Undo reset (`undo`), its messages back at the chat's end, and the chat at its very bottom with them (`toEnd`), wherever it was
 * scrolled, in the frame they're drawn: once there are more than the `shown` there were as it was clicked (the user's call,
 * Dec 24: "when u clcik undo reset it should scroll u down to very boottom").
 */
function useUndoAtEnd(undo: (() => Promise<void>) | null, shown: number, toEnd: () => void): (() => Promise<void>) | null {
  const asked = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (asked.current === null || shown <= asked.current) return;
    asked.current = null;
    toEnd();
  }, [shown, toEnd]);
  return useMemo(
    () =>
      undo &&
      (() => {
        asked.current = shown;
        return undo().catch((err: unknown) => {
          asked.current = null;
          throw err;
        });
      }),
    [undo, shown],
  );
}
