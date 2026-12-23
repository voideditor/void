import type { FileUIPart, UIMessage } from "ai";
import { useMemo } from "react";
import { localInput } from "../shared/newChat";
import { ownsSession, type AppState, type Message, type Thread } from "../shared/types";
import { api } from "./api";
import { stopReply } from "./chat";
import type { useDraft } from "./chatDraft";
import { openProject } from "./openProjects";
import { queryClient, stateKey, updateState, useStableCallbacks } from "./queries";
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

/** What a reset put back in a chat's input box, by chat: taken out again by its Undo reset, where the box still starts with it. */
const putBack = new Map<string, { text: string; files: FileUIPart[] }>();

/**
 * A chat's messages reset to (docs/design.md, Resetting to a message; the user's calls, Dec 23): the chat back to before one, it
 * and all after it taken out, its words and files back in the input box above what's typed, the worktree's files as they are.
 * An older edit's Undo edit as it was. None for one only to read (archived).
 */
export function useChatReset(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>) {
  return { resetting: useResetting(thread, readOnly, draft), undoReset: useUndoReset(thread, readOnly, draft) };
}

function useResetting(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>): Resetting | null {
  const reset = async (id: string) => {
    openChatProject(thread);
    const { state, text, files } = await api.resetChat(thread.id, id);
    putBack.set(thread.id, { text, files });
    draft.restoreInput(text, files);
    await updateState(() => Promise.resolve(state));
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
  const [before, last] = thread.messages.slice(-2);
  const live = messages.at(-1);
  const lone = !thread.steers?.length && last?.role === "user" && localInput(last) && before?.role !== "user"
    && !(live?.role === "assistant" && live.parts.some((p) => p.type === "steering-message"));
  if (lone && resetting) void resetting.reset(last.id).catch(() => stopReply(thread.id));
  else stopReply(thread.id);
}

/** The chat's Undo reset, while its last reset can be undone (nothing added since): what it put in the box taken out again. */
function useUndoReset(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>): (() => Promise<void>) | null {
  const undo = async () => {
    await updateState(() => api.undoReset(thread.id));
    const put = putBack.get(thread.id);
    putBack.delete(thread.id);
    if (put) draft.takeOut(put.text, put.files);
  };
  const stable = useStableCallbacks({ undo });
  return !readOnly && thread.reset && thread.messages.length === thread.reset.at ? stable.undo : null;
}
