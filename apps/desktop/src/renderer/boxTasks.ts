import type { FileUIPart } from "ai";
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
import type { Target } from "./target";
import { report } from "./ui/ErrorPopups";

// What a board's box makes, sent (shellActions' makeTask): a task run, at once and whole, or put in the backlog; a PR
// reviewer; a recurring task.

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
  return { chat: taskBeingMade(s.state, made, queryClient.getQueryData(chatOriginQuery.queryKey)), made };
}

/**
 * A chat started from a box: its page at once, whole, as it'll be saved, its reply asked for at once and given once it's
 * made (its worktree's made meanwhile); the box emptied for the next. If it can't be made, back to the box, what was typed
 * back in it.
 */
function startChat(s: Shell, target: Target, input: CreateThreadInput) {
  const from = s.view;
  const { chat, made } = newTask(s, input);
  const done = startMaking(chat);
  // Its task keeps the column its board had, if it had tabs (shown if it was), and the boards' is closed and empty again;
  // with none, the task's is its own first one (hidden, till its changes come: changesFirst.ts).
  const owner = taskRootOf({ ...s.state, threads: [...s.state.threads, chat] }, chat).id;
  s.setSides((all) => {
    const boards = all[NEW_TAB];
    if (!boards || tabsOf(boards.panes).length === 0) return all;
    return { ...all, [owner]: { open: boards.open || (all[owner] ?? closedSide).open, panes: boards.panes }, [NEW_TAB]: closedSide };
  });
  if (from.kind === "new") s.markBox(from.target, false);
  s.openThread(chat.id);
  // Asked to make it first, so its reply, asked for with its page, waits in the main process till it's saved.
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
      if (!draftOf(draftKey(target))) setDraft(draftKey(target), input.text);
      const shown = s.viewNow.current;
      if (shown.kind === "thread" && shown.threadId === chat.id) flushSync(() => s.setView(from));
      done(false);
      report(err);
    },
  );
}

/** A backlog task: its row on the board at once, as it'll be saved, the box's files gone with what was typed (back if it fails). */
async function addBacklog(s: Shell, box: Box, input: CreateThreadInput) {
  const { chat, made } = newTask(s, input);
  const done = startMaking(chat);
  const files = (to: FileUIPart[]) => s.setView((current) => (current?.kind === "new" ? { ...current, files: to } : current));
  if (box.files.length) files([]);
  try {
    queryClient.setQueryData(stateKey, (await api.createThread(made)).state);
    done(true);
  } catch (err) {
    done(false);
    if (box.files.length) files(box.files);
    throw err;
  }
}

/** What a box makes: on every project's board, in the project picked in it (or none). */
export async function makeTask(s: Shell, box: Box, target: Target, sent: { text: string; task: NewTask }): Promise<void> {
  const { text, task } = sent;
  const made = { title: task.title, visibility: task.visibility, ...some("priority", task.priority), ...some("status", task.status) };
  // Its settings as the box shows them: the latest a task's chats start with (shared/chatSettings.ts).
  const input = { ...target, text, files: box.files, spec: s.aiSettings?.startInSpec.manager ?? true, ...made, ...(s.aiSettings && newSettings(s.aiSettings, "main")) };
  // A PR reviewer or a recurring task: a project's.
  const inProject = () => {
    if (!target.projectId) throw new Error("Review bots and repeating sessions are a project's: make one on its board.");
    return target.projectId;
  };
  switch (task.kind) {
    case "run":
      startChat(s, target, { ...input, ...some("worktreeName", box.send?.worktreeName) });
      return;
    case "backlog":
      await addBacklog(s, box, { ...input, start: false });
      return;
    case "reviewer":
      // Its Name, else none: its first line's till the model names it, as a session's is (main's addRepoReviewer).
      await makeReviewer(s, inProject(), { name: task.title, instructions: text, model: input.model, effort: input.effort, fast: input.fast });
      return;
    // A recurring task: a task as any other, made now (opened, as one run is), and again on its schedule.
    case "recurring": {
      const { state: next, threadId } = await api.addRecurring({ projectId: inProject(), text, ...task.schedule, ...made });
      queryClient.setQueryData(stateKey, next);
      if (threadId) s.openThread(threadId);
    }
  }
}

/**
 * A PR reviewer (named by its first line, if it's not named), in its board's Bots, its page opened once it's made (A bot): it
 * reviews every commit in its project's tasks on this computer (none's made in the cloud: that's out of the app for now).
 */
async function makeReviewer(s: Shell, projectId: string, bot: { name: string; instructions: string; model?: string | undefined; effort?: Effort | undefined; fast?: boolean | undefined }): Promise<void> {
  const from = s.view;
  const had = new Set(s.state.repoReviewers.map((r) => r.id));
  const { name, instructions, model, effort, fast } = bot;
  // The box's model (its pill), and that model's effort and fast mode, the bot's reviews'.
  await updateState(() => api.addRepoReviewer({ projectId, name, instructions, runs: "local", ...some("model", model), ...some("effort", effort), ...(fast && { fast }) }));
  // The project's bot that wasn't there before: its page, if the board it was made on still shows.
  const made = queryClient.getQueryData<AppState>(stateKey)?.repoReviewers.find((r) => r.projectId === projectId && !had.has(r.id));
  if (made && s.viewNow.current === from) s.setView(botPage(made));
}
