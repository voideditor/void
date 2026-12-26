import type { FileUIPart } from "ai";
import { flushSync } from "react-dom";
import { newSettings } from "../shared/chatSettings";
import { listed } from "../shared/threadInfo";
import { ownsSession, type AppState, type CreateThreadInput, type RepoReviewer } from "../shared/types";
import { api } from "./api";
import { NEW_TAB } from "./ChatTabs";
import { draftKey, draftOf, isBlank, setDraft } from "./composerDrafts";
import { unfoldSessions } from "./foldedSessions";
import { setIncognito } from "./incognito";
import { accountOf, startMaking, startReply, taskBeingMade } from "./making";
import type { NewTask } from "./NewChat";
import { openProject } from "./openProjects";
import { chatOriginQuery, putState, queryClient, stateKey, updateState } from "./queries";
import { chainOf, taskRootOf, type Box, type Shell } from "./shell";
import { closedSide, tabsOf } from "./sideTabs";
import type { Target } from "./target";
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
  return { chat: taskBeingMade(s.state, made, queryClient.getQueryData(chatOriginQuery.queryKey)), made };
}

/**
 * A chat started from a box: its page at once, whole, as it'll be saved, its reply asked for at once and given once it's
 * made (its worktree's made meanwhile); the box emptied for the next. `stay` (⌘↩): the board stays, the chat's row on it, and
 * its column stays the board's. If it can't be made, back to its board as the app has it then, what was sent back in its
 * box's draft, if nothing's been put there since: what was typed and attached, and Just me if it was sent with it (a project
 * whose folder's gone: Folder disconnected in its box's place, what was typed kept for it).
 */
function startChat(s: Shell, target: Target, input: CreateThreadInput, stay = false) {
  const from = s.view;
  // Just me's board, if it was sent private: on again with what was sent, if that comes back.
  const privateTo = input.visibility === "private" ? s.justMeFor : null;
  // Its box's draft as it's sent, the team's then: put back there, whichever team's shown by the time it fails.
  const key = draftKey(target);
  const { chat, made } = newTask(s, input);
  const done = startMaking(chat);
  if (from.kind === "new") s.markBox(from.target, false);
  const shown = listed(chat);
  const withIt = { ...s.state, threads: [...s.state.threads, shown] };
  const root = taskRootOf(withIt, shown);
  if (ownsSession(root, accountOf(s.state, [chat]))) openProject(chat.projectId);
  // The board stays, its row in sight there: in a worktree a session works in, it's one of that one's (making.ts), under its row.
  if (stay) unfoldSessions(chainOf(withIt, shown).map((t) => t.id));
  else {
    // Its task keeps the column its board had, if it had tabs (shown if it was), and the boards' is closed and empty again;
    // with none, the task's is its own first one (hidden, with no tabs).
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
      putState(next);
      done(true);
      void queryClient.invalidateQueries({ queryKey: ["status", chat.projectId] });
    },
    (err: unknown) => {
      // What was typed and attached back in its box, and Just me if it went private, shown as the chat goes: only while it's
      // as sending left it (nothing typed or attached there since). Never into a new draft: the next one sent (shared, Just me
      // off once this one went) would take this one's words and files with it.
      if (isBlank(draftOf(key))) {
        setDraft(key, { text: input.text, files: input.files ?? [] });
        if (privateTo) setIncognito(privateTo, true);
      }
      // The state read again first, and set with the board in one frame (its page reads it as it's drawn: useDrawnWithChanges),
      // so its board's drawn whole as the chat goes, as it now is: what failed may have changed it (a folder found gone asks
      // for its folder in its box's place), never its box a frame before that.
      const back = (next?: AppState) => {
        const shown = s.viewNow.current;
        flushSync(() => {
          if (next) putState(next);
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

/** What a box makes, of what's typed and attached in it: on every project's board, in the project picked in it (or none). */
export async function makeTask(s: Shell, { target }: Box, sent: { text: string; files: FileUIPart[]; task: NewTask; stay?: boolean }): Promise<void> {
  const { text, files, task, stay = false } = sent;
  const made = { title: task.title, visibility: task.visibility };
  // Its settings as the box shows them: the latest a task's chats start with (shared/chatSettings.ts).
  const input = { ...target, text, files, ...made, ...(s.aiSettings && newSettings(s.aiSettings, "main")) };
  switch (task.kind) {
    case "run":
      startChat(s, target, input, stay);
      return;
    // A recurring task: a task as any other, made now (opened, as one run is), and again on its schedule.
    case "recurring": {
      if (!target.projectId) throw new Error("Repeating sessions are a project's: make one on its board.");
      const { state: next, threadId } = await api.addRecurring({ projectId: target.projectId, text, ...task.schedule, ...made });
      putState(next);
      if (threadId) {
        openProject(target.projectId);
        if (!stay) s.openThread(threadId);
      }
    }
  }
}

/** `name`, or with the next number free, one none of `taken` is: a project's PR reviews are asked for by name (main/reviewAsks.ts). */
function freeName(name: string, taken: string[]): string {
  const has = new Set(taken.map((t) => t.toLowerCase()));
  let free = name;
  for (let n = 2; has.has(free.toLowerCase()); n++) free = `${name} ${n}`;
  return free;
}

/**
 * A PR review in a project, as its onboarding makes it (ReviewOnboard: the board's PR Review +), in its board's PR Review: it reviews
 * its project's tasks on this computer (none's made in the cloud: that's out of the app for now), with the model a new
 * session starts with, and that model's effort and fast mode. Given back as it's saved.
 */
export async function makeReview(s: Shell, projectId: string, bot: { name: string; instructions: string }): Promise<RepoReviewer> {
  const botsNow = () => (queryClient.getQueryData<AppState>(stateKey) ?? s.state).repoReviewers.filter((r) => r.projectId === projectId);
  const before = botsNow();
  const had = new Set(before.map((r) => r.id));
  const settings = s.aiSettings && newSettings(s.aiSettings, "main");
  await updateState(() =>
    api.addRepoReviewer({
      projectId,
      name: freeName(bot.name, before.map((r) => r.name)),
      instructions: bot.instructions,
      runs: "local",
      ...some("model", settings?.model),
      ...some("effort", settings?.effort),
      ...(settings?.fast && { fast: true }),
    }),
  );
  const made = botsNow().find((r) => !had.has(r.id));
  if (!made) throw new Error("Couldn’t make the PR review.");
  return made;
}
