import { agentTurnEnded } from "./agent/agents";
import { aiSettings, isBusy, lookAgainFor, replyTo } from "./ai";
import { online, onNetwork } from "./connection";
import { repliesHeld } from "./replies";
import { goOnAsResume, hasItsModel, mayComeBack, mayGoOn, waitSaid } from "./resumeAfterQuit";
import { stateChanged } from "./state";
import type { Store } from "./store";

// The chats whose replies the connection cut off (Thread.failed's `offline`) go on by themselves once it's back (the user's call,
// Dec 24: "yes they should resume"), as those a quit cut off do (resumeAfterQuit.ts), each from where it stopped; and those a quit
// cut off whose own model wasn't there as the app started (`model`), once it is, whatever the connection. Looked for only while
// one waits, those still waiting as the app starts too.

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
    // One that waited for its model, waited for no more (archived meanwhile), is as the quit left it: Interrupted, for Resume.
    if (t.failed?.model) {
      delete t.failed;
      t.stopped = { at: Date.now(), by: "quit" };
    }
    delete t.failed?.offline;
  });
  stateChanged();
  await agentTurnEnded(id, "error");
}

/** Back online, or its model looked for: it goes on, or, where it can't (its model gone, it's waiting on the user), it's left; its model still not there, it waits on. */
async function goOn(store: Store, id: string): Promise<void> {
  const chat = await store.thread(id);
  if (!chat?.failed?.offline || isBusy(id)) return;
  // Its agent looked for while offline can have lost its models; one that waits for its model is looked for again.
  if (chat.model && !hasItsModel(chat, await aiSettings())) await lookAgainFor(chat.model).catch(() => null);
  const ai = await aiSettings();
  // Still not there: it says what it waits for now (signed in, its model not listed yet, say); its provider removed meanwhile, it
  // can't come back by itself, so it waits no more.
  if (chat.failed.model && !hasItsModel(chat, ai)) return mayComeBack(chat.model ?? "", ai) ? waitSaid(store, chat, ai) : leave(store, id);
  // One the connection cut off goes on in the reply it had begun, as a failed one's Resume has it; one a quit cut off that waited
  // for its model, as any the quit cut off goes on (resumeAfterQuit.ts).
  if (!(await mayGoOn(store, chat, ai))) await leave(store, id);
  else if (chat.failed.model) await goOnAsResume(store, chat);
  else replyTo(id, chat.model);
}

/** Looks so far: one whose model it waits for is looked for every so many (ASK_LOOKS), whatever the connection. */
let looks = 0;

async function look(store: Store): Promise<void> {
  const waiting = (await store.threads()).filter((t) => t.failed?.offline);
  if (waiting.length === 0) {
    clearInterval(timer);
    timer = undefined;
    return;
  }
  // Archived as it waited: it never goes on by itself, nor once it's restored.
  for (const { id, archivedAt } of waiting) if (archivedAt) await leave(store, id);
  const going = async (ids: { id: string }[]) => {
    for (const { id } of ids) await goOn(store, id).catch((err: unknown) => console.error("Couldn't go on with a chat that waited:", err));
  };
  if (looks++ % ASK_LOOKS === 0) await going(waiting.filter((t) => t.failed?.model));
  const offline = waiting.filter((t) => !t.failed?.model);
  if (offline.length > 0 && (await isBack())) await going(offline);
}

/** A look, now, unless one's going. */
let lookNow = () => {};

/** As the connection cuts a reply off, and as the app starts: looks for it to be back till no chat waits for it. */
export function goOnOnceOnline(store: Store): void {
  lookNow = () => {
    // Signed out, they wait till someone's in again (stopSessions.ts).
    if (looking || repliesHeld()) return;
    looking = true;
    void look(store)
      .catch((err: unknown) => console.error("Couldn't look for the connection:", err))
      .finally(() => (looking = false));
  };
  if (timer) return;
  timer = setInterval(() => lookNow(), LOOK_MS);
  // The first look at once: a model that wasn't there as its providers were last listed may be now (resumeAfterQuit.ts takeCutOff).
  lookNow();
}

/** A provider connected, or looked for again (signed in to, say: ai.ts): those waiting for their model looked for now, not up to 30 s on. */
export function lookForModels(): void {
  if (!timer) return;
  looks = 0;
  lookNow();
}
