import { rm } from "node:fs/promises";
import path from "node:path";
import { settingsOf } from "../shared/chatSettings";
import { savedLog, waitingFor } from "../shared/messages";
import type { AiSettings, Thread } from "../shared/types";
import { notResumed } from "./agent/agents";
import { aiSettings, isBusy, replyTo } from "./ai";
import { requireModel } from "./replies";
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
 * Whether it goes on by itself. Not an archived chat, a PR review's (prReviews.ts settles those), one that was asking the user
 * something (theirs to answer), nor one whose own model isn't there now (a local one not up yet): its reply would fall back to
 * another model, maybe a cloud one, and only the user may send it there.
 */
async function goesOn(store: Store, chat: Thread, ai: AiSettings | null): Promise<boolean> {
  if (!ai || !chat.model || settingsOf(chat, ai).option?.id !== chat.model) return false;
  if (chat.archivedAt || chat.reviewRun || chat.role === "reviewer" || chat.stopped?.by !== "quit") return false;
  return !waitingFor(savedLog(chat.messages)) && !(await store.worktreeArchived(chat.worktreePath));
}

/**
 * Each goes on as Resume would (goesOn): a reply cut off partway told to continue, one cut off before its first words asked for
 * again. An agent's that doesn't owes its parent no report after all, its parent told it was cut off (agent/agents.ts).
 */
export async function resumeCutOff(store: Store): Promise<void> {
  const ids = [...waiting];
  waiting = new Set();
  const ai = ids.length ? await aiSettings().catch(() => null) : null;
  for (const id of ids) {
    try {
      // Gone on already: what was sent to it as it replied, sent as the app started (steering.ts sendLeftOver).
      if (isBusy(id)) continue;
      const chat = await store.thread(id);
      if (!chat) continue;
      const last = chat.messages.at(-1);
      if (!last || !chat.model || !(await goesOn(store, chat, ai))) {
        await notResumed(store, id);
        continue;
      }
      // Checked again as its reply picks its model: it may have gone since (ai.ts NotItsModel).
      requireModel(id, chat.model);
      if (last.role === "assistant") await say(id, RESUME_WORDS);
      else replyTo(id);
    } catch (err) {
      console.error("Couldn’t resume a chat the last quit cut off:", err);
    }
  }
}
