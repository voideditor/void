import { rm } from "node:fs/promises";
import path from "node:path";
import { savedLog, waitingFor } from "../shared/messages";
import { notResumed } from "./agent/agents";
import { isBusy, replyTo } from "./ai";
import { say } from "./state";
import { isThreadId, readJson, writeJson, type Store } from "./store";

// The chats a quit (an update's restart too) cut off as they replied go on by themselves once the app's started again and its
// window's drawn, as Resume would have them (renderer/Resume.tsx). A crash or a kill leaves no list: those chats wait for Resume.

/** Resume's words, for a reply cut off partway. */
export const RESUME_WORDS = "Continue from where you stopped.";

const fileOf = (store: Store) => path.join(store.dir, "resume-after-quit.json");

/** Read as the app starts, gone on with once its window's drawn. */
let waiting = new Set<string>();

/** As the app quits, once its replies are saved (replyDrafts.ts): the chats it cut off, and any it hadn't got to going on with. */
export async function rememberCutOff(store: Store, replying: readonly string[]): Promise<void> {
  const ids = [...new Set([...replying, ...waiting])];
  if (ids.length === 0) await rm(fileOf(store), { force: true });
  else await writeJson(fileOf(store), { threads: ids });
}

/** As the app starts, before any reply does: the chats the last quit cut off. Read once: a crash before they go on doesn't repeat it. */
export async function takeCutOff(store: Store): Promise<ReadonlySet<string>> {
  const file = fileOf(store);
  const saved = await readJson<{ threads?: unknown }>(file).catch(() => null);
  await rm(file, { force: true }).catch(() => {});
  const ids = Array.isArray(saved?.threads) ? saved.threads : [];
  waiting = new Set(ids.filter((id): id is string => typeof id === "string" && isThreadId(id)));
  return waiting;
}

/**
 * Each goes on as Resume would: a reply cut off partway told to continue, one cut off before its first words asked for again.
 * Not an archived chat's, a PR review's (prReviews.ts settles those), nor one that was asking the user something (theirs to
 * answer): an agent's of those owes its parent no report after all, its parent told it was cut off (agent/agents.ts).
 */
export async function resumeCutOff(store: Store): Promise<void> {
  const ids = [...waiting];
  waiting = new Set();
  for (const id of ids) {
    try {
      // Gone on already: what was sent to it as it replied, sent as the app started (steering.ts sendLeftOver).
      if (isBusy(id)) continue;
      const chat = await store.thread(id);
      if (!chat) continue;
      const last = chat.messages.at(-1);
      const goesOn = !chat.archivedAt && !chat.reviewRun && chat.role !== "reviewer" && chat.stopped?.by === "quit" &&
        !waitingFor(savedLog(chat.messages)) && !(await store.worktreeArchived(chat.worktreePath));
      if (!last || !goesOn) await notResumed(store, id);
      else if (last.role === "assistant") await say(id, RESUME_WORDS);
      else replyTo(id);
    } catch (err) {
      console.error("Couldn’t resume a chat the last quit cut off:", err);
    }
  }
}
