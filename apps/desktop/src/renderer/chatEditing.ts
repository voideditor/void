import type { FileUIPart } from "ai";
import { useMemo } from "react";
import { localInput } from "../shared/newChat";
import { ownsSession, type AppState, type Message, type Thread } from "../shared/types";
import { api } from "./api";
import type { useDraft } from "./chatDraft";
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
function typed(m: Message): boolean {
  return m.role === "user" && localInput(m) && m.text.trim() !== "";
}

/**
 * A chat's messages edited (docs/design.md, Editing a message): sent as edited, with the files its edit box left it
 * (Attachments), the worktree's files as they are; Undo edit under the last one typed, if an edit made it. None for one only
 * to read (archived).
 */
export function useChatEditing(thread: Thread, readOnly: boolean, draft: ReturnType<typeof useDraft>, prompt?: Message): Editing | null {
  const recall = (id: string) => {
    if (!prompt || prompt.id !== id || prompt.edit) return null;
    return draft.sending(async () => {
      const state = await api.recallMessage(thread.id, id);
      if (!state) return false; // Output arrived before the click reached main. Use the ordinary inline editor.
      draft.restoreInput(prompt.text, prompt.parts?.filter((p) => p.type === "file"));
      await updateState(() => Promise.resolve(state));
      return true;
    });
  };
  const send = async (id: string, text: string, attached?: FileUIPart[]) => {
    openChatProject(thread);
    await updateState(() => api.editMessage(thread.id, id, { text, ...(attached && { files: attached }) }));
    return true;
  };
  const undo = (id: string) => updateState(() => api.undoEdit(thread.id, id));
  const stable = useStableCallbacks({ send, undo, recall });
  return useMemo(() => {
    if (readOnly) return null;
    const mine = thread.messages.filter(typed);
    const ids = new Set(mine.map((m) => m.id));
    const last = mine.at(-1);
    return { can: (id) => ids.has(id), ...stable, undoable: last?.edit ? last.id : null, action: "Send", files: true };
  }, [thread.messages, readOnly, stable]);
}
