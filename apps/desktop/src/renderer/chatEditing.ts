import type { FileUIPart } from "ai";
import { useMemo } from "react";
import { userCall } from "../shared/spec";
import { ownsSession, type AppState, type Message, type Thread } from "../shared/types";
import { api } from "./api";
import { useChoose } from "./ConfirmDialog";
import { openProject } from "./openProjects";
import { queryClient, stateKey, updateState, useStableCallbacks } from "./queries";
import { taskRootOf } from "./shell";
import type { Editing } from "./UserBubble";

/** Sending to a session (including one of its agents) only expands its project if the session is mine. */
export function openChatProject(chat: Pick<Thread, "id" | "projectId">) {
  const state = queryClient.getQueryData<AppState>(stateKey);
  const info = state?.threads.find((t) => t.id === chat.id);
  if (state && info && ownsSession(taskRootOf(state, info), state.accountId)) openProject(chat.projectId);
}

/** A message the user typed, with words (not an agent's report, a command's output, or files sent alone): one to edit. */
function typed(m: Message, spec: boolean): boolean {
  if (m.role !== "user" || m.inboxId || m.viaChat) return false;
  if (!spec && !m.app) return m.text.trim() !== "";
  const call = userCall(m.text);
  return (call.name === "text" || call.name === "message") && call.text.trim() !== "";
}

/**
 * A chat's messages edited (docs/design.md, Editing a message), in Chat and Spec mode: sent as edited, with the files
 * its edit box left it (Attachments), asking first whether to put the worktree's files back where they've changed since; Undo
 * edit under the last one typed, if an edit made it. None for one only to read (archived).
 */
export function useChatEditing(thread: Thread, readOnly: boolean): Editing | null {
  const choose = useChoose();
  const send = async (id: string, text: string, attached?: FileUIPart[]) => {
    const changed = await api.editChanged(thread.id, id);
    const rewind = changed
      ? await choose({
          title: "Rewind the files too?",
          description: "Should we rewind just the chat, or also the files? You can always undo this.",
          action: "Chat and files",
          also: "Chat only",
          cancelOnBackdrop: true,
        })
      : "also";
    if (rewind === null) return false;
    openChatProject(thread);
    await updateState(() => api.editMessage(thread.id, id, { text, ...(attached && { files: attached }) }, rewind === "action"));
    return true;
  };
  const undo = (id: string) => updateState(() => api.undoEdit(thread.id, id));
  const stable = useStableCallbacks({ send, undo });
  return useMemo(() => {
    if (readOnly) return null;
    const mine = thread.messages.filter((message) => typed(message, thread.mode === "spec"));
    const ids = new Set(mine.map((m) => m.id));
    const last = mine.at(-1);
    return { can: (id) => ids.has(id), send: stable.send, undoable: last?.edit ? last.id : null, undo: stable.undo, action: "Send", files: true };
  }, [thread.messages, thread.mode, readOnly, stable]);
}
