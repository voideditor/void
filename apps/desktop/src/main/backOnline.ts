import { agentTurnEnded } from "./agent/agents";
import { aiSettings, isBusy, lookAgainFor, replyTo } from "./ai";
import { online, onNetwork } from "./connection";
import { repliesHeld } from "./replies";
import { hasItsModel, mayGoOn } from "./resumeAfterQuit";
import { stateChanged } from "./state";
import type { Store } from "./store";

// The chats whose replies the connection cut off (Thread.failed's `offline`) go on by themselves once it's back (the user's call,
// Dec 24: "yes they should resume"), as those a quit cut off do (resumeAfterQuit.ts), each from where it stopped. Looked for only
// while one waits, those still waiting as the app starts too.

/** How often it's looked for: only the computer asked, for nothing (the checks' as often as VOID_ONLINE_EVERY_MS). */
const LOOK_MS = (process.argv.includes("--mock-ai") && Number(process.env.VOID_ONLINE_EVERY_MS)) || 5000;
/** The sites asked as the computer's back on a network, then once in so many looks. */
const ASK_LOOKS = 6;
/** With its lid closed, a Mac wakes for seconds at a time, often with a network: a chat goes on only once it's been awake for so many looks. */
const AWAKE_LOOKS = 3;

let timer: ReturnType<typeof setInterval> | undefined;
let looking = false;
let lookedAt = 0;
let awake = 0;
let untilAsked = 0;

/** Whether the connection's back, by this look and those before it. */
async function isBack(): Promise<boolean> {
  const now = Date.now();
  // Looks come evenly but across a sleep.
  awake = now - lookedAt > 3 * LOOK_MS ? 0 : awake + 1;
  lookedAt = now;
  if (awake === 0 || !onNetwork()) untilAsked = 0;
  if (awake < AWAKE_LOOKS || !onNetwork() || untilAsked-- > 0) return false;
  untilAsked = ASK_LOOKS - 1;
  return online();
}

/** One that can't go on by itself: left Interrupted, saying why, for the user's Resume; an agent's parent told it failed. */
async function leave(store: Store, id: string): Promise<void> {
  await store.update(id, (t) => {
    delete t.failed?.offline;
  });
  stateChanged();
  await agentTurnEnded(id, "error");
}

/** Back online: it goes on, or, where it can't (its model gone, it's waiting on the user), it's left. */
async function goOn(store: Store, id: string): Promise<void> {
  const chat = await store.thread(id);
  if (!chat?.failed?.offline || isBusy(id)) return;
  // Its agent looked for while offline can have lost its models.
  if (chat.model && !hasItsModel(chat, await aiSettings())) await lookAgainFor(chat.model).catch(() => null);
  if (await mayGoOn(store, chat, await aiSettings())) replyTo(id, chat.model);
  else await leave(store, id);
}

async function look(store: Store): Promise<void> {
  const waiting = (await store.threads()).filter((t) => t.failed?.offline);
  if (waiting.length === 0) {
    clearInterval(timer);
    timer = undefined;
    return;
  }
  // Archived as it waited: it never goes on by itself, nor once it's restored.
  for (const { id, archivedAt } of waiting) if (archivedAt) await leave(store, id);
  if (!(await isBack())) return;
  for (const { id } of waiting) await goOn(store, id).catch((err: unknown) => console.error("Couldn't go on with a chat the connection cut off:", err));
}

/** As the connection cuts a reply off, and as the app starts: looks for it to be back till no chat waits for it. */
export function goOnOnceOnline(store: Store): void {
  timer ??= setInterval(() => {
    // Signed out, they wait till someone's in again (stopSessions.ts).
    if (looking || repliesHeld()) return;
    looking = true;
    void look(store)
      .catch((err: unknown) => console.error("Couldn't look for the connection:", err))
      .finally(() => (looking = false));
  }, LOOK_MS);
}
