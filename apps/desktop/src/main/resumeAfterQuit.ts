import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { settingsOf } from "../shared/chatSettings";
import { RESUME_WORDS, savedLog, waitingFor } from "../shared/messages";
import { lostWords, reconnect } from "../shared/settingsWords";
import { isHiddenChat, type AiSettings, type Thread } from "../shared/types";
import { notResumed } from "./agent/agents";
import { aiSettings, isBusy, replyTo } from "./ai";
import { asksOpen } from "./keptAsks";
import { KnownProviders, type Listed } from "./providers/known";
import { goingOnSoon } from "./replies";
import { afterCrash } from "./replyDrafts";
import { stateChanged } from "./state";
import { appendSteers, steerOf } from "./steering";
import { isThreadId, readJson, writeJson, type Store } from "./store";

// The chats a quit (an update's restart too) cut off as they replied go on by themselves once the app's started again and its
// window's drawn, as Resume would have them (renderer/Resume.tsx). A crash or a kill leaves no list of them, but the run's mark
// (`running`): the replies it cut off, as their drafts have them, go on so too, once (Mathew's call, Jan 2): one that was itself
// going on after a crash, cut off again, waits for Resume, so a crash can't repeat. What was asking the user is left asking
// (keptAsks.ts).

const fileOf = (store: Store) => path.join(store.dir, "resume-after-quit.json");

/** Read as the app starts, gone on with once its window's drawn. */
let waiting = new Set<string>();

/** As the app quits, once its replies are saved (replyDrafts.ts): the chats it cut off, and any it hadn't got to going on with. */
export async function rememberCutOff(store: Store, replying: readonly string[]): Promise<void> {
  await writeJson(fileOf(store), { threads: [...new Set([...replying, ...waiting])] });
}

/**
 * As the app starts, before any reply does: the chats the last quit cut off; the run marked in their list's place till it quits
 * (rememberCutOff), so a mark found is a crash's, and then the replies it cut off go on (`recovered`: replyDrafts.ts), but those
 * going on by themselves after a crash as it came (`again`), which are left for Resume. Neither found, the last run was an earlier
 * version's (it leaves no list with none to go on), and its replies wait for Resume. Read once: a crash before they go on doesn't
 * repeat it.
 */
export async function takeCutOff(store: Store, recovered: { cut: string[]; again: string[] }): Promise<ReadonlySet<string>> {
  const file = fileOf(store);
  const saved = await readJson<{ threads?: unknown; running?: unknown }>(file).catch(() => null);
  await writeJson(file, { threads: [], running: true }).catch((err: unknown) => console.error("Couldn't mark this run:", err));
  if (saved?.running === true) {
    waiting = new Set(recovered.cut);
    for (const id of waiting) afterCrash.add(id);
  } else {
    const ids = Array.isArray(saved?.threads) ? saved.threads : [];
    waiting = new Set(ids.filter((id): id is string => typeof id === "string" && isThreadId(id)));
  }
  // Shown at work from the window's first frame, never Interrupted till each is gone on with (resumeOne); stopped meanwhile, it
  // never goes on (ai.ts interrupt). One that can't go on by itself, whatever its model's doing, is Interrupted from that frame;
  // one whose model wasn't there as its providers were last listed waits for it from then, saying so as they were
  // (waitForModel), for reading them now can take a while (waitForModels); looked for again at once (backOnline.ts).
  const listing = lastListing(await new KnownProviders(path.join(store.dir, "known-providers.json")).read().catch(() => ({})));
  for (const id of waiting) {
    const shown = await soonOf(store, id, listing);
    if (shown === "goes") goingOnSoon.add(id);
    if (shown === "waits") waiting.delete(id);
  }
  soon = new Set(goingOnSoon);
  return waiting;
}

/** Providers and their models, as the AI settings have them (waitWords). */
type Listing = Pick<AiSettings, "models" | "providers">;

/** The providers and their models as last listed (known-providers.json). */
const lastListing = (known: Record<string, Listed>): Listing => ({ models: Object.values(known).flatMap((l) => l.models), providers: Object.values(known).map((l) => l.status) });

/** Whether a model was there as its providers were last listed: listed then, and not lost; or its provider wasn't, so nothing says it's missing. */
function lastThere(model: string, listing: Listing): boolean {
  const listed = listing.models.find((m) => m.id === model);
  return listed ? !listed.off : !listing.providers.some((p) => p.id === model.split("/")[0]);
}

/** Those shown at work as the app started (takeCutOff), to go on by themselves: whether one's been stopped since (ai.ts interrupt). */
let soon = new Set<string>();
const stoppedSoon = (id: string) => soon.has(id) && !goingOnSoon.has(id);

/**
 * How a chat the last quit cut off shows from the window's first frame (takeCutOff): at work, to go on by itself, as far as can be
 * told before its model's looked for (mayGoOn: "goes"); waiting for its model, which wasn't there as its providers were last
 * listed ("waits"); or Interrupted, one that can't go on by itself. One whose asks all ended as they were answered, the quit coming
 * as it was to go on, goes on (keptAsks.ts keepAsking).
 */
async function soonOf(store: Store, id: string, listing: Listing): Promise<"goes" | "waits" | null> {
  const chat = await store.thread(id).catch(() => null);
  if (!chat?.model || (chat.stopped?.by ?? "quit") !== "quit") return null;
  const { asking: _, ...answered } = chat;
  if (!(await goesOnBySelf(store, asksOpen(chat) ? chat : answered).catch(() => false))) return null;
  if (lastThere(chat.model, listing)) return "goes";
  await waitForModel(store, chat, listing);
  return "waits";
}

/** Whether its own model's there now, to reply: not one a removed provider's, nor one whose provider's lost (a local one not up yet). */
export function hasItsModel(chat: Thread, ai: AiSettings): boolean {
  const { option } = settingsOf(chat, ai);
  return !!option && option.id === chat.model && !option.off;
}

/**
 * Whether a chat cut off may go on by itself, this way or once what it waits for is back (backOnline.ts). Not an archived chat, one
 * from an earlier version that's never shown (isHiddenChat), one that was asking the user something (theirs to answer: it's
 * left asking, keptAsks.ts), nor one whose own model isn't there now: another may be a cloud one, and only the user may send it
 * there.
 */
export async function mayGoOn(store: Store, chat: Thread, ai: AiSettings): Promise<boolean> {
  return hasItsModel(chat, ai) && (await goesOnBySelf(store, chat));
}

/** Whether it may go on by itself, its model aside (mayGoOn). */
async function goesOnBySelf(store: Store, chat: Thread): Promise<boolean> {
  if (chat.archivedAt || isHiddenChat(chat) || chat.asking?.length) return false;
  return !waitingFor(savedLog(chat.messages)) && !(await store.worktreeArchived(chat.worktreePath));
}

/**
 * One whose own model isn't there as the app starts (a local one not up yet, its provider signed out): it says so and waits for
 * it, looked for again, and goes on once it's back (backOnline.ts), never on another (Mathew's call, Jan 2, over Andrew's of Dec
 * 22: Interrupted, for Resume).
 */
async function waitForModel(store: Store, chat: Thread, ai: Listing): Promise<void> {
  await store.update(chat.id, (t) => {
    delete t.stopped;
    t.failed = { at: Date.now(), why: waitWords(chat.model ?? "", ai), offline: true, model: true };
  });
  stateChanged();
}

/**
 * Whether a chat's own model, not there now, may come back by itself: it's listed (its provider lost, signed out, not running), or
 * its provider is; not one whose provider, or whose provider's account, was removed, which only the user brings back.
 */
export const mayComeBack = (model: string, ai: Pick<AiSettings, "models" | "providers">): boolean =>
  ai.models.some((m) => m.id === model) || ai.providers.some((p) => p.id === model.split("/")[0]);

/** One whose own model isn't there: it waits for it (waitForModel), one that may come back; else it's left Interrupted, for Resume. */
async function waitOrLeave(store: Store, chat: Thread, ai: AiSettings): Promise<void> {
  if (mayComeBack(chat.model ?? "", ai)) return waitForModel(store, chat, ai);
  await notResumed(store, chat.id);
  stateChanged();
}

/**
 * What it says it waits for: its provider, lost (signed out, not on this computer, its key gone), named, and what to do about
 * that, where in Settings a link (a coding agent's: lostWords; another's: reconnect), one form for both; else (a local one not
 * running yet, say) its model, by name.
 */
export function waitWords(model: string, ai: Pick<AiSettings, "models" | "providers">): string {
  const listed = ai.models.find((m) => m.id === model);
  const provider = ai.providers.find((p) => p.id === (listed?.provider ?? model.split("/")[0]));
  if (!provider?.off || provider.off === "not-running") return `waiting for ${modelName(model, ai)}`;
  return provider.agent ? lostWords(provider) : reconnect(provider.name);
}

/** What a chat waiting for its model says, said again as that changes (its provider signed in to, its model not there yet). */
export async function waitSaid(store: Store, chat: Thread, ai: AiSettings): Promise<void> {
  const why = waitWords(chat.model ?? "", ai);
  if (!chat.failed?.model || chat.failed.why === why) return;
  await store.update(chat.id, (t) => {
    if (t.failed?.model) t.failed.why = why;
  });
  stateChanged();
}

/**
 * A model by its name: its label, where its provider lists it; one no provider lists now (which no menu has), by its own ID, its
 * provider's name after it, or that's ID (“test (Codex)”). The model menu shows what a Resume would go on with instead.
 */
function modelName(model: string, ai: Pick<AiSettings, "models" | "providers">): string {
  const listed = ai.models.find((m) => m.id === model);
  if (listed) return listed.label;
  const [provider = "", ...rest] = model.split("/");
  // Its provider by its name, where one's listed; else by its ID.
  const by = ai.providers.find((p) => p.id === provider)?.name ?? provider;
  return rest.length > 0 ? `${rest.join("/")} (${by})` : model;
}

/** How long the window's made waiting for waitForModels at most: most are told by then, a slow agent never holds it up for long. */
const MODELS_MS = 500;

/**
 * waitForModels, before the window's made, for a while at most (MODELS_MS): what's told by then is there from its first frame, never
 * at work then Interrupted; what's told after, once that's known. Nothing waited for with none the last quit cut off.
 */
export const waitForModelsAWhile = (store: Store): Promise<void> =>
  Promise.race([waitForModels(store).catch((err: unknown) => console.error("Couldn't say which chats wait for their model:", err)), delay(MODELS_MS)]);

/**
 * As the app starts, as its window's made: those the last quit cut off whose own model isn't there say they wait for it
 * (waitForModel), or, one that can't come back, are left Interrupted.
 */
export async function waitForModels(store: Store): Promise<void> {
  const ai = waiting.size > 0 ? await aiSettings().catch(() => null) : null;
  if (!ai) return;
  for (const id of waiting) {
    const chat = await store.thread(id);
    if (!chat?.model || chat.stopped?.by !== "quit" || chat.asking?.length || hasItsModel(chat, ai) || !(await goesOnBySelf(store, chat))) continue;
    waiting.delete(id);
    goingOnSoon.delete(id);
    await waitOrLeave(store, chat, ai);
  }
}

/**
 * Each goes on as Resume would (mayGoOn): a reply cut off partway told to continue, one cut off before its first words asked for
 * again; one whose own model isn't there, once it is (waitForModel). An agent's that doesn't owes its parent no report after all,
 * its parent told it was cut off (agent/agents.ts).
 */
export async function resumeCutOff(store: Store): Promise<void> {
  const ids = [...waiting];
  waiting = new Set();
  const ai = ids.length ? await aiSettings().catch(() => null) : null;
  for (const id of ids) {
    // Gone on already: what was sent to it as it replied, sent as the app started (steering.ts sendLeftOver).
    if (!isBusy(id)) await resumeOne(store, id, ai).catch((err: unknown) => console.error("Couldn’t resume a chat the last quit cut off:", err));
    goingOnSoon.delete(id);
    // Gone on, or not after all: shown so.
    stateChanged();
  }
}

async function resumeOne(store: Store, id: string, ai: AiSettings | null): Promise<void> {
  const chat = await store.thread(id);
  // Asking the user what it asked before (answered since and about to go on, as the quit came): theirs, never cut off. Or
  // waiting for its model already (waitForModels).
  if (!chat || chat.asking?.length || chat.failed?.model) return;
  const goes = await goesOnBySelf(store, chat);
  // Stopped meanwhile (ai.ts interrupt): left as its Stop left it.
  if (stoppedSoon(id)) return;
  const last = chat.messages.at(-1);
  if (!last || !chat.model || !ai || chat.stopped?.by !== "quit" || !goes) return notResumed(store, id);
  if (!hasItsModel(chat, ai)) return waitOrLeave(store, chat, ai);
  await goOnAsResume(store, chat);
}

/**
 * A chat a quit cut off gone on with as Resume would (renderer/Resume.tsx): Resume's words, the app's, after what waited in its
 * queue, as Resume has them (steering.ts addSteer), what was sent as it was about to go on too (waitsToGoOn), for a reply cut off
 * partway; for one cut off before its first words, that reply asked for again. Its reply on its model alone, checked again as it
 * picks one, however long that waits: it may have gone since (replies.ts onItsModel). One that waited for its model, once it's
 * back, the same (backOnline.ts).
 */
export async function goOnAsResume(store: Store, chat: Thread): Promise<void> {
  if (chat.messages.at(-1)?.role === "assistant") await store.update(chat.id, (t) => void appendSteers(t, [...(t.steers ?? []), { ...steerOf(RESUME_WORDS, []), app: true }]));
  replyTo(chat.id, chat.model);
  // The page told at once, so the reply it's asked for has its words, and it's at work from then (renderer/chat.ts replyToSaved).
  stateChanged();
}
