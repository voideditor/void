import { useLayoutEffect } from "react";
import type { AppState, ChatMessages, Thread, ThreadInfo } from "../shared/types";
import { api, held, heldNow, holdWith, keepHeld, readChatNow } from "./api";
import { makingNow } from "./making";
import { queryClient, stateKey, withPending } from "./queries";

// A chat's messages are read only where they're shown (main/store.ts keeps none but the few in use): the page holds those of
// the chats it shows and keeps drawn (KeptChats), those being made, those replying here (chat.ts), and a few read ahead as
// what opens them is reached (a row or a tab pointed at, or come to by the keyboard). It says which with each call
// (api.ts), and each state sent has their messages as they change. Every other chat is its info alone (ThreadInfo).

/** Why a chat's held: kept drawn, shown next (useReadFirst), read ahead, replying here (chat.ts). Made chats are making.ts's. */
export type Holder = "kept" | "shown" | "ahead" | "reply";

const holders = new Map<string, Set<Holder>>();
/** How many chats read ahead are held, the latest: one pointed at, then another, the first still there to click. */
const AHEAD = 3;
const ahead: string[] = [];
/** Reads going, by chat. */
const reading = new Map<string, Promise<boolean>>();

holdWith(() => new Set([...holders.keys(), ...makingNow().making.map((t) => t.id)]));

/** The page's state with the messages it holds now (none it's let go). */
function showHeld(): void {
  queryClient.setQueryData<AppState>(stateKey, (state) => state && withPending({ ...state, messages: heldNow() }));
}

/** A chat's messages as the page's state has them: one read ahead alone isn't put in it (what's drawn reads it) till it's shown. */
const inState = (id: string): ChatMessages | undefined => queryClient.getQueryData<AppState>(stateKey)?.messages?.[id];
/** Held only as read ahead: pointed at, its messages are kept, and nothing's drawn again as they come. */
const aheadOnly = (id: string): boolean => [...(holders.get(id) ?? [])].every((by) => by === "ahead");

function hold(id: string, by: Holder): void {
  const why = holders.get(id) ?? new Set<Holder>();
  why.add(by);
  holders.set(id, why);
}

/**
 * The chats held `by` held no more, but those `keep` says: once nothing holds a chat, its messages are let go, with nothing
 * drawn again (nothing shows it): the page's state drops them with its next change (heldNow). Drawn again, the whole window
 * was, each time pointing at a row or a tab let go of a chat read ahead before it (AHEAD): 70 ms of the window's CPU on every
 * project's board.
 */
function release(by: Holder, keep: (id: string) => boolean): void {
  for (const [id, why] of holders) {
    if (!why.has(by) || keep(id)) continue;
    why.delete(by);
    if (why.size === 0) {
      holders.delete(id);
      held.delete(id);
    }
  }
}

/** Whether the page has a chat's messages: held, or it's being made (making.ts has them). */
export const isHeld = (id: string): boolean => held.has(id) || makingNow().making.some((t) => t.id === id);

/**
 * A chat's messages, held from now on `by` (till it's let go by that): read from the main process unless they're held already.
 * Resolves once they're held (true), or there's no such chat (false).
 */
export function readChat(id: string, by: Holder = "ahead"): Promise<boolean> {
  hold(id, by);
  if (by === "ahead") {
    const at = ahead.indexOf(id);
    if (at >= 0) ahead.splice(at, 1);
    ahead.push(id);
    const out = ahead.splice(0, Math.max(0, ahead.length - AHEAD));
    if (out.length > 0) release("ahead", (other) => !out.includes(other));
  }
  if (isHeld(id)) return Promise.resolve(true);
  let read = reading.get(id);
  if (!read) {
    read = api.readChat(id).then(
      (messages) => {
        reading.delete(id);
        if (!messages) return false;
        keepHeld(id, messages);
        if (!aheadOnly(id)) showHeld();
        return held.has(id);
      },
      () => {
        reading.delete(id);
        return false;
      },
    );
    reading.set(id, read);
  }
  return read;
}

/**
 * A chat's messages held `by`, read at once if they aren't yet (a call the page waits on): for a chat shown in the frame it's
 * asked for in, with whatever else the click or key changed, though it wasn't read ahead (a key, Back, a notification, a click
 * before its read's back). Whether they're held: a long one's aren't yet, read while the page goes on (`whenRead`), as waiting on it
 * would freeze the window.
 */
export function readNow(id: string, by: Holder): boolean {
  hold(id, by);
  if (isHeld(id)) {
    // Read ahead, so not in the state yet: put in it now, in the frame that shows it.
    if (held.has(id) && inState(id) !== held.get(id)) showHeld();
    return true;
  }
  if (queryClient.getQueryData<AppState>(stateKey)?.threads.find((t) => t.id === id)?.long) {
    void readChat(id, by);
    return false;
  }
  const messages = readChatNow(id);
  if (!messages) return false;
  keepHeld(id, messages);
  showHeld();
  return held.has(id);
}

/** The read of a chat that's going, if one is: whether it's held then. */
export const whenRead = (id: string): Promise<boolean> | undefined => reading.get(id);

/** A chat read ahead as what opens it is reached (pointed at, or come to by the keyboard): opened, it shows at once. */
export const readAhead = (id: string): void => void readChat(id).catch(() => {});

/** Holds just these chats `by` (shown next, replying here), letting go of the others it held. */
export function holdOnly(by: Holder, ids: readonly string[]): void {
  release(by, (id) => ids.includes(id));
  for (const id of ids) hold(id, by);
}

/** Lets go of a chat held `by` (its reply here over, say). */
export function letGo(id: string, by: Holder): void {
  release(by, (other) => other !== id);
}

/**
 * The chats kept drawn (KeptChats, the side column's too) held while they are; any not held yet (shown some other way than
 * shell.ts asks) read at once, so it's drawn again whole before the frame's painted.
 */
export function useHeldKept(kept: readonly string[]): void {
  const key = kept.join("\n");
  useLayoutEffect(() => {
    const ids = key ? key.split("\n") : [];
    holdOnly("kept", ids);
    for (const id of ids) readNow(id, "kept");
  }, [key]);
}

/** Whole chats, by their infos and messages: the same object while both are, so what shows them doesn't draw again. */
const wholes = new WeakMap<ThreadInfo, WeakMap<ChatMessages, WholeChat>>();

/** A chat whole: as listed, and its messages. */
export type WholeChat = Thread & ThreadInfo;

/** A chat whole (its info and its messages: ThreadView's), if the page holds its messages; else null. */
export function chatOf(state: Pick<AppState, "messages">, info: ThreadInfo): WholeChat | null {
  const messages = state.messages?.[info.id];
  if (!messages) return null;
  let byMessages = wholes.get(info);
  if (!byMessages) wholes.set(info, (byMessages = new WeakMap()));
  let thread = byMessages.get(messages);
  if (!thread) byMessages.set(messages, (thread = { ...info, messages: messages.messages, ...(messages.steers && { steers: messages.steers }) }));
  return thread;
}

/** A chat of the state's whole, by its id (chatOf): null if it isn't listed or the page doesn't hold its messages. */
export function chatIn(state: Pick<AppState, "threads" | "messages">, id: string): WholeChat | null {
  const info = state.threads.find((t) => t.id === id);
  return info ? chatOf(state, info) : null;
}
