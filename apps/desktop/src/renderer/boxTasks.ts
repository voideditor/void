import type { FileUIPart } from "ai";
import { flushSync } from "react-dom";
import type { AppState, CreateThreadInput } from "../shared/types";
import { api } from "./api";
import { NEW_TAB } from "./ChatTabs";
import { askVoidSwarm, WHY } from "./ConnectGitHub";
import { startMaking, startReply, taskBeingMade } from "./making";
import { firstLine, type NewTask, type Where } from "./NewChat";
import { draftKey, draftOf, setDraft } from "./newChatDrafts";
import { chatOriginQuery, queryClient, stateKey, updateState } from "./queries";
import { botPage, closedSide, taskRootOf, type Box, type Shell } from "./shell";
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

/** A new task, as it'll be saved (making.ts), given an ID of its own: thrown for what it can't be, before anything's shown. */
const newTask = (s: Shell, input: CreateThreadInput) => taskBeingMade(s.state, { ...input, id: crypto.randomUUID() }, queryClient.getQueryData(chatOriginQuery.queryKey));

/**
 * A chat started from a box: its page at once, whole, as it'll be saved, its reply asked for at once and given once it's
 * made (its worktree's made meanwhile); the box emptied for the next. If it can't be made, back to the box, what was typed
 * back in it.
 */
function startChat(s: Shell, target: Target, input: CreateThreadInput) {
  const from = s.view;
  const chat = newTask(s, input);
  const done = startMaking(chat);
  // Its task keeps the column its board had (shown if it was), and the boards' is closed and empty again.
  const owner = taskRootOf({ ...s.state, threads: [...s.state.threads, chat] }, chat).id;
  s.setSides((all) => {
    const boards = all[NEW_TAB] ?? closedSide;
    return { ...all, [owner]: { open: boards.open || (all[owner] ?? closedSide).open, panes: boards.panes }, [NEW_TAB]: closedSide };
  });
  if (from.kind === "new") s.markBox(from.target, false);
  s.openThread(chat.id);
  // Asked to make it first, so its reply, asked for with its page, waits in the main process till it's saved.
  const making = api.createThread({ ...input, id: chat.id });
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
  const chat = newTask(s, input);
  const done = startMaking(chat);
  const files = (to: FileUIPart[]) => s.setView((current) => (current?.kind === "new" ? { ...current, files: to } : current));
  if (box.files.length) files([]);
  try {
    queryClient.setQueryData(stateKey, (await api.createThread({ ...input, id: chat.id })).state);
    done(true);
  } catch (err) {
    done(false);
    if (box.files.length) files(box.files);
    throw err;
  }
}

/** What a box makes: on every project's board, in the project picked in it (or none). False: nothing (GitHub not connected for a PR reviewer). */
export async function makeTask(s: Shell, box: Box, target: Target, sent: { text: string; task: NewTask }): Promise<boolean> {
  const { text, task } = sent;
  const made = { title: task.title, visibility: task.visibility, ...some("priority", task.priority) };
  const input = { ...target, text, files: box.files, spec: s.aiSettings?.mode === "spec", ...made, ...some("model", s.aiSettings?.model) };
  // A PR reviewer or a recurring task: a project's.
  const inProject = () => {
    if (!target.projectId) throw new Error("PR reviewers and recurring tasks are a project's: make one on its board.");
    return target.projectId;
  };
  switch (task.kind) {
    case "run":
      startChat(s, target, { ...input, ...some("worktreeName", box.send?.worktreeName) });
      return true;
    case "backlog":
      await addBacklog(s, box, { ...input, start: false });
      return true;
    case "reviewer":
      return makeReviewer(s, inProject(), { name: task.title || firstLine(text), instructions: text, where: task.where });
    // A recurring task: a task as any other, made now (opened, as one run is), and again every hour, day or week.
    case "recurring": {
      const { state: next, threadId } = await api.addRecurring({ projectId: inProject(), text, every: task.every, ...made });
      queryClient.setQueryData(stateKey, next);
      if (threadId) s.openThread(threadId);
      return true;
    }
  }
}

/**
 * A PR reviewer (named by its first line, if it's not named), in its board's Bots, its page opened once it's made (A bot).
 * Local, it reviews every commit in its project's tasks on this computer. In the cloud (off for now), GitHub's connected
 * first (reviewers find whose pull requests are whose by it), then void-swarm's access to the repository's asked for; not
 * connected, nothing's made: false.
 */
async function makeReviewer(s: Shell, projectId: string, { name, instructions, where }: { name: string; instructions: string; where: Where }): Promise<boolean> {
  const from = s.view;
  const had = new Set(s.state.repoReviewers.map((r) => r.id));
  if (where === "local") {
    await updateState(() => api.addRepoReviewer({ projectId, name, instructions, runs: "local" }));
  } else {
    // Void's servers out of reach, saving it says so: GitHub isn't asked for first.
    if (s.state.cloud.available && !(await s.connectGitHub(WHY.reviewer))) return false;
    await updateState(() => api.addRepoReviewer({ projectId, name, instructions, runs: "pr" }));
    await askVoidSwarm(s.confirm, s.state.projects.find((p) => p.id === projectId)?.repo ?? null);
  }
  // The project's bot that wasn't there before: its page, if the board it was made on still shows.
  const made = queryClient.getQueryData<AppState>(stateKey)?.repoReviewers.find((r) => r.projectId === projectId && !had.has(r.id));
  if (made && s.viewNow.current === from) s.setView(botPage(made));
  return true;
}
