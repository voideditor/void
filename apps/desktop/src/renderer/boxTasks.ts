import type { FileUIPart } from "ai";
import { flushSync } from "react-dom";
import { newSettings } from "../shared/chatSettings";
import { listed } from "../shared/threadInfo";
import { ownsSession, type AppState, type CreateThreadInput, type Effort, type Priority } from "../shared/types";
import { api } from "./api";
import { NEW_TAB } from "./ChatTabs";
import { setIncognito } from "./incognito";
import { accountOf, startMaking, startReply, taskBeingMade } from "./making";
import type { NewTask } from "./NewChat";
import { draftKey, draftOf, setDraft } from "./newChatDrafts";
import { openProject } from "./openProjects";
import { chatOriginQuery, queryClient, stateKey, updateState } from "./queries";
import { botPage, boxAt, boxOf, taskRootOf, type Box, type Shell } from "./shell";
import { closedSide, tabsOf } from "./sideTabs";
import type { Target } from "./target";
import { report } from "./ui/ErrorPopups";

/** An optional prop, left out while it has no value. */
function some<K extends string, V>(key: K, value: V | null | undefined): Partial<Record<K, V>> {
  const prop: Partial<Record<K, V>> = {};
  if (value !== null && value !== undefined) prop[key] = value;
  return prop;
}

/** The box's files changed (the box shown as it is). */
export function changeFiles(s: Shell, change: (files: FileUIPart[], box: Box) => FileUIPart[]) {
  s.setView((current) => {
    const shown = current ?? s.view;
    const box = boxOf(s.state, shown);
    if (!box) return shown;
    const files = change(box.files, box);
    if (files === box.files) return shown;
    return shown.kind === "all" ? { ...shown, pick: box.target, files } : boxAt(box.target, files);
  });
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
 * made (its worktree's made meanwhile); the box emptied for the next. `stay` (⌘↩): the board stays, the chat's row on it, and
 * its column stays the board's. If it can't be made, back to its board as the app has it then, what was sent back in its
 * box, if nothing's been put there since: what was typed, after ⌘↩ the files sent, and Just me if it was sent with it (a
 * project whose folder's gone: Folder disconnected in its box's place, what was typed kept for it).
 */
function startChat(s: Shell, target: Target, input: CreateThreadInput, stay = false) {
  const from = s.view;
  // Just me's board, if it was sent private: on again with what was sent, if that comes back.
  const privateTo = input.visibility === "private" ? s.justMeFor : null;
  const { chat, made } = newTask(s, input);
  const done = startMaking(chat);
  if (from.kind === "new") s.markBox(from.target, false);
  const shown = listed(chat);
  const root = taskRootOf({ ...s.state, threads: [...s.state.threads, shown] }, shown);
  if (ownsSession(root, accountOf(s.state, [chat]))) openProject(chat.projectId);
  if (!stay) {
    // Its task keeps the column its board had, if it had tabs (shown if it was), and the boards' is closed and empty again;
    // with none, the task's is its own first one (hidden, till its changes come: changesFirst.ts).
    const owner = root.id;
    s.setSides((all) => {
      const boards = all[NEW_TAB];
      if (!boards || tabsOf(boards.panes).length === 0) return all;
      return { ...all, [owner]: { open: boards.open || (all[owner] ?? closedSide).open, panes: boards.panes }, [NEW_TAB]: closedSide };
    });
    s.openThread(chat.id);
  }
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
      // What was sent back in its box, shown as the chat goes, only while it's as sending left it (nothing typed there since,
      // nor attached): what was typed; after ⌘↩, its board kept, the files sent too; and Just me, if it went private. Never
      // into a new draft: the next one sent (shared, Just me off once this one went) would take this one's files with it.
      const key = draftKey(target);
      const boxNow = boxOf(s.state, s.viewNow.current);
      if (!draftOf(key) && !(boxNow && draftKey(boxNow.target) === key && boxNow.files.length > 0)) {
        setDraft(key, input.text);
        const sent = input.files ?? [];
        if (stay && sent.length) changeFiles(s, (now, box) => (now.length === 0 && draftKey(box.target) === key ? sent : now));
        if (privateTo) setIncognito(privateTo, true);
      }
      // The state read again first, and set with the board in one frame (its page reads it as it's drawn: useDrawnWithChanges),
      // so its board's drawn whole as the chat goes, as it now is: what failed may have changed it (a folder found gone asks
      // for its folder in its box's place), never its box a frame before that.
      const back = (next?: AppState) => {
        const shown = s.viewNow.current;
        flushSync(() => {
          if (next) queryClient.setQueryData(stateKey, next);
          if (shown.kind === "thread" && shown.threadId === chat.id) s.setView(from);
        });
        done(false);
        report(err);
      };
      void queryClient.cancelQueries({ queryKey: stateKey }, { revert: false });
      void api.getState().then(back, () => back());
    },
  );
}

/** What a box makes: on every project's board, in the project picked in it (or none). */
export async function makeTask(s: Shell, { target, files }: Box, sent: { text: string; task: NewTask; stay?: boolean }): Promise<void> {
  const { text, task, stay = false } = sent;
  const made = { title: task.title, visibility: task.visibility, ...some("priority", task.priority), ...some("status", task.status) };
  // Its settings as the box shows them: the latest a task's chats start with (shared/chatSettings.ts).
  const input = { ...target, text, files, ...made, ...(s.aiSettings && newSettings(s.aiSettings, "main")) };
  // A PR reviewer or a recurring task: a project's.
  const inProject = () => {
    if (!target.projectId) throw new Error("Review bots and repeating sessions are a project's: make one on its board.");
    return target.projectId;
  };
  switch (task.kind) {
    case "run":
      startChat(s, target, input, stay);
      return;
    case "reviewer":
      // Its Name, else none: its first line's till the model names it, as a session's is (main's addRepoReviewer).
      await makeReviewer(s, inProject(), { name: task.title, instructions: text, priority: task.priority, model: input.model, effort: input.effort, fast: input.fast }, stay);
      return;
    // A recurring task: a task as any other, made now (opened, as one run is), and again on its schedule.
    case "recurring": {
      const { state: next, threadId } = await api.addRecurring({ projectId: inProject(), text, ...task.schedule, ...made });
      queryClient.setQueryData(stateKey, next);
      if (threadId) {
        openProject(target.projectId);
        if (!stay) s.openThread(threadId);
      }
    }
  }
}

/**
 * A PR reviewer (named by its first line, if it's not named), in its board's Bots, its page opened once it's made (A bot): it
 * reviews every commit in its project's tasks on this computer (none's made in the cloud: that's out of the app for now).
 */
async function makeReviewer(
  s: Shell,
  projectId: string,
  bot: { name: string; instructions: string; priority?: Priority | undefined; model?: string | undefined; effort?: Effort | undefined; fast?: boolean | undefined },
  stay = false,
): Promise<void> {
  const from = s.view;
  const had = new Set(s.state.repoReviewers.map((r) => r.id));
  const { name, instructions, priority, model, effort, fast } = bot;
  // The box's model (its pill), and that model's effort and fast mode, the bot's reviews'.
  await updateState(() => api.addRepoReviewer({ projectId, name, instructions, runs: "local", ...some("priority", priority), ...some("model", model), ...some("effort", effort), ...(fast && { fast }) }));
  // The project's bot that wasn't there before: its page, if the board it was made on still shows.
  const made = queryClient.getQueryData<AppState>(stateKey)?.repoReviewers.find((r) => r.projectId === projectId && !had.has(r.id));
  if (made && !stay && s.viewNow.current === from) s.setView(botPage(made));
}
