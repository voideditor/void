import { rm } from "node:fs/promises";
import path from "node:path";
import { settingsOf } from "../shared/chatSettings";
import { RESUME_WORDS, savedLog, waitingFor } from "../shared/messages";
import { isHiddenChat, type AiSettings, type Thread } from "../shared/types";
import { notResumed } from "./agent/agents";
import { aiSettings, isBusy, replyTo } from "./ai";
import { steered } from "./state";
import { isThreadId, readJson, writeJson, type Store } from "./store";

// The chats a quit (an update's restart too) cut off as they replied go on by themselves once the app's started again and its
// window's drawn, as Resume would have them (renderer/Resume.tsx). A crash or a kill leaves no list: those chats wait for Resume.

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

/** Whether its own model's there now, to reply: not one a removed provider's, nor one whose provider's lost (a local one not up yet). */
export function hasItsModel(chat: Thread, ai: AiSettings): boolean {
  const { option } = settingsOf(chat, ai);
  return !!option && option.id === chat.model && !option.off;
}

/**
 * Whether a chat cut off may go on by itself, this way or once the connection's back (backOnline.ts). Not an archived chat, one
 * from an earlier version that's never shown (isHiddenChat), one that was asking the user something (theirs to answer: it's
 * left asking, keptAsks.ts), nor one whose own model isn't there now: another may be a cloud one, and only the user may send it
 * there.
 */
export async function mayGoOn(store: Store, chat: Thread, ai: AiSettings): Promise<boolean> {
  if (!hasItsModel(chat, ai) || chat.archivedAt || isHiddenChat(chat) || chat.asking?.length) return false;
  return !waitingFor(savedLog(chat.messages)) && !(await store.worktreeArchived(chat.worktreePath));
}

/**
 * Each goes on as Resume would (mayGoOn): a reply cut off partway told to continue, one cut off before its first words asked for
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
      // Asking the user what it asked before (answered since and about to go on, as the quit came): theirs, never cut off.
      if (!chat || chat.asking?.length) continue;
      const last = chat.messages.at(-1);
      if (!last || !chat.model || !ai || chat.stopped?.by !== "quit" || !(await mayGoOn(store, chat, ai))) {
        await notResumed(store, id);
        continue;
      }
      // Its model checked again as its reply picks one, however long that waits: it may have gone since (replies.ts onItsModel).
      // Resume's words, the app's, its reply asked for on its model alone.
      if (last.role === "assistant") await steered(id, RESUME_WORDS, [], { app: true, model: chat.model });
      else replyTo(id, chat.model);
    } catch (err) {
      console.error("Couldn’t resume a chat the last quit cut off:", err);
    }
  }
}
