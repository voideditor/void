import type { FileUIPart } from "ai";
import { flushSync } from "react-dom";
import { settingsOf } from "../shared/bots";
import { newSettings } from "../shared/chatSettings";
import { listed } from "../shared/threadInfo";
import { ownsSession, type AppState, type Bot, type CreateThreadInput } from "../shared/types";
import { api } from "./api";
import { NEW_TAB } from "./ChatTabs";
import { draftKey, draftOf, isBlank, setDraft } from "./composerDrafts";
import { setIncognito } from "./incognito";
import { accountOf, startMaking, startReply, taskBeingMade } from "./making";
import type { NewTask } from "./NewChat";
import { openProject } from "./openProjects";
import { chatOriginQuery, putState, queryClient, stateKey } from "./queries";
import { taskRootOf, type Box, type Shell } from "./shell";
import { closedSide, tabsOf } from "./sideTabs";
import type { Target } from "./target";
import { report } from "./ui/ErrorPopups";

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
 * whose folder's gone: Folder disconnected in its box's place, what was typed kept for it). `draft`: its box's, if it isn't a
 * board's.
 */
function startChat(s: Shell, target: Target, input: CreateThreadInput, { stay = false, draft }: { stay?: boolean; draft?: string } = {}) {
  const from = s.view;
  // Just me's board, if it was sent private: on again with what was sent, if that comes back.
  const privateTo = input.visibility === "private" ? s.justMeFor : null;
  // Its box's draft as it's sent, the team's then: put back there, whichever team's shown by the time it fails.
  const key = draft ?? draftKey(target);
  const { chat, made } = newTask(s, input);
  const done = startMaking(chat);
  if (from.kind === "new") s.markBox(from.target, false);
  const shown = listed(chat);
  const root = taskRootOf({ ...s.state, threads: [...s.state.threads, shown] }, shown);
  if (!chat.botId && ownsSession(root, accountOf(s.state, [chat]))) openProject(chat.projectId);
  if (!stay) {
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

/** A session, of what's typed and attached in a board's box: on every project's board, in the project picked in it (or none). */
export async function makeTask(s: Shell, { target }: Box, { text, files, task, stay = false }: { text: string; files: FileUIPart[]; task: NewTask; stay?: boolean }): Promise<void> {
  // Its settings as the box shows them: the latest a task's chats start with (shared/chatSettings.ts).
  startChat(s, target, { ...target, text, files, ...task, ...(s.aiSettings && newSettings(s.aiSettings, "main")) }, { stay });
}

/** A bot's box's draft: its own place, in its project. */
export const botDraftKey = (bot: Bot): string => draftKey({ projectId: bot.projectId, worktreePath: `bot:${bot.id}` });

/**
 * A bot's session, made with the first message sent it from its page (its box, or Run now): with the bot's settings, off its
 * project's default branch, as its first schedule due makes it (main/botRuns.ts). Its page is the session's from then on, so
 * nothing's opened. `title`: when a run ran, over its message.
 */
export function startBotSession(s: Shell, bot: Bot, { text, files = [], title = "" }: { text: string; files?: FileUIPart[]; title?: string }): void {
  const project = s.state.projects.find((p) => p.id === bot.projectId);
  const target: Target = { projectId: bot.projectId, worktreePath: null, ...(project?.git && project.defaultBranch && { baseBranch: project.defaultBranch }) };
  const input = { ...target, text, files, title, worktreeName: bot.name, visibility: "private" as const, botId: bot.id };
  startChat(s, target, { ...input, ...(s.aiSettings && newSettings(s.aiSettings, "main")), ...settingsOf(bot) }, { stay: true, draft: botDraftKey(bot) });
}
