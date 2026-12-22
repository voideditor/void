import { flushSync } from "react-dom";
import { newSettings } from "../shared/chatSettings";
import type { AppState, CreateThreadInput, Effort } from "../shared/types";
import { api } from "./api";
import { NEW_TAB } from "./ChatTabs";
import { startMaking, startReply, taskBeingMade } from "./making";
import type { NewTask } from "./NewChat";
import { draftKey, draftOf, setDraft } from "./newChatDrafts";
import { chatOriginQuery, queryClient, stateKey, updateState } from "./queries";
import { botPage, taskRootOf, type Box, type Shell } from "./shell";
import { closedSide, tabsOf } from "./sideTabs";
import { report } from "./ui/ErrorPopups";

/** An optional prop, left out while it has no value. */
function some<K extends string, V>(key: K, value: V | null | undefined): Partial<Record<K, V>> {
  const prop: Partial<Record<K, V>> = {};
  if (value !== null && value !== undefined) prop[key] = value;
  return prop;
}

/**
 * A new task, as it'll be saved (making.ts): IDs for it and its message, the ones it's made with (`made`), so the message
 * shown is the one saved. Thrown for what it can't be, before anything's shown.
 */
function newTask(s: Shell, input: CreateThreadInput) {
  const made = { ...input, id: crypto.randomUUID(), messageId: crypto.randomUUID() };
  return { chat: taskBeingMade(s.state, { ...made, mode: s.aiSettings?.mode ?? "chat" }, queryClient.getQueryData(chatOriginQuery.queryKey)), made };
}

/** Start the reply immediately, even when the board stays open. Restore the draft if creation fails. */
function startChat(s: Shell, input: CreateThreadInput, inPlace: boolean) {
  const from = s.view;
  const { chat, made } = newTask(s, input);
  const done = startMaking(chat);
  if (!inPlace) {
    // Opening the chat takes the board's side tabs with it.
    const owner = taskRootOf({ ...s.state, threads: [...s.state.threads, chat] }, chat).id;
    s.setSides((all) => {
      const boards = all[NEW_TAB];
      if (!boards || tabsOf(boards.panes).length === 0) return all;
      return { ...all, [owner]: { open: boards.open || (all[owner] ?? closedSide).open, panes: boards.panes }, [NEW_TAB]: closedSide };
    });
    if (from.kind === "new") s.markBox(from.target, false);
    s.openThread(chat.id);
  }
  // Asked to make it first, so its reply waits in the main process till it's saved.
  const making = api.createThread(made);
  startReply(chat);
  making.then(
    ({ state: next }) => {
      queryClient.setQueryData(stateKey, next);
      done(true);
      void queryClient.invalidateQueries({ queryKey: ["status", chat.projectId] });
    },
    (err: unknown) => {
      // What was typed back in its box (unless something else has been typed there since), shown as the chat goes.
      const key = draftKey(input);
      if (!draftOf(key)) setDraft(key, input.text);
      const shown = s.viewNow.current;
      if (shown.kind === "thread" && shown.threadId === chat.id) flushSync(() => s.setView(from));
      done(false);
      report(err);
    },
  );
}

/** What a box makes: on every project's board, in the project picked in it (or none). */
export async function makeTask(s: Shell, box: Box, sent: { text: string; task: NewTask; inPlace?: boolean }): Promise<void> {
  const { target } = box;
  const { text, task, inPlace = false } = sent;
  const made = { title: task.title, visibility: task.visibility, ...some("priority", task.priority) };
  // Its settings as the box shows them: the latest a task's chats start with (shared/chatSettings.ts).
  const input = { ...target, text, files: box.files, ...made, ...(s.aiSettings && newSettings(s.aiSettings, "main")) };
  // A PR reviewer or a recurring task: a project's.
  const inProject = () => {
    if (!target.projectId) throw new Error("Review bots and repeating sessions are a project's: make one on its board.");
    return target.projectId;
  };
  switch (task.kind) {
    case "run":
      startChat(s, { ...input, ...some("worktreeName", box.send?.worktreeName) }, inPlace);
      return;
    case "reviewer":
      // Its Name, else none: its first line's till the model names it, as a session's is (main's addRepoReviewer).
      await makeReviewer(s, inProject(), { name: task.title, instructions: text, model: input.model, effort: input.effort, fast: input.fast }, inPlace);
      return;
    // A recurring task runs now and again on its schedule.
    case "recurring": {
      const { state: next, threadId } = await api.addRecurring({ projectId: inProject(), text, ...task.schedule, ...made });
      queryClient.setQueryData(stateKey, next);
      if (threadId && !inPlace) s.openThread(threadId);
    }
  }
}

/** A local PR reviewer in the board's Bots, opened after creation unless submitted in place. */
async function makeReviewer(s: Shell, projectId: string, bot: { name: string; instructions: string; model?: string | undefined; effort?: Effort | undefined; fast?: boolean | undefined }, inPlace: boolean): Promise<void> {
  const from = s.view;
  const had = new Set(s.state.repoReviewers.map((r) => r.id));
  const { name, instructions, model, effort, fast } = bot;
  // The box's model (its pill), and that model's effort and fast mode, the bot's reviews'.
  await updateState(() => api.addRepoReviewer({ projectId, name, instructions, runs: "local", ...some("model", model), ...some("effort", effort), ...(fast && { fast }) }));
  if (inPlace) return;
  // The project's bot that wasn't there before: its page, if the board it was made on still shows.
  const made = queryClient.getQueryData<AppState>(stateKey)?.repoReviewers.find((r) => r.projectId === projectId && !had.has(r.id));
  if (made && s.viewNow.current === from) s.setView(botPage(made));
}
