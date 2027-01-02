import { BrowserWindow, ipcMain } from "electron";
import { doing } from "./doing";
import type { Api, AppState, ChatMessages, Events, Holding, PageCall, StateDelta, ThreadInfo } from "../shared/types";

/** How the main process answers each of the page's calls (shared/types.ts Api): the same, its promise optional. */
export type Handlers = { [K in keyof Api]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Awaited<ReturnType<Api[K]>> };

/** The app's window: there's one, made again only once it's closed. */
export const appWindow = (): BrowserWindow | null => BrowserWindow.getAllWindows()[0] ?? null;

let unseenChange: () => void = () => {};
/** `listener`, told the state changed with no page there to read it again: the window closed, the app still on, on a Mac. */
export const onUnseenChange = (listener: () => void): void => void (unseenChange = listener);

/** Tells the page something it didn't ask for. */
export function emit<E extends keyof Events>(event: E, ...args: Events[E]): void {
  if (event === "state:changed" && !appWindow()) unseenChange();
  for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.send(event, ...args);
}

/** The states loadState made: an answer with one sends only the threads the page doesn't have. */
const states = new WeakSet();
export function stateAnswer(state: AppState): AppState {
  states.add(state);
  return state;
}
const isState = (value: unknown): value is AppState => typeof value === "object" && value !== null && states.has(value);

/** How a state's chats are sent (main/store.ts): each one's version, and the messages of those a page holds open. */
export interface Chats {
  versionOf: (thread: ThreadInfo) => number;
  /** The chats the page holds open, as its latest call says: kept whole while it does. */
  held: (holding: Holding) => void;
  /** As `held`; and each read whole now, if it isn't kept so, to be sent. */
  hold: (holding: Holding) => Promise<void>;
  /** A chat's messages as kept whole, at its version now; null if it isn't. */
  messagesNow: (id: string) => ChatMessages | null;
  /** A chat's messages at once, read now if they aren't kept so. */
  messagesAtOnce: (id: string) => ChatMessages | null;
}

/**
 * Each page's threads, as sent to it, by version, by page (a page makes its id as it loads, so a reload starts afresh).
 * Answers go out in the order they're made, so the page has what this says by the time it reads an answer that counts on it.
 */
const pages = new Map<string, Map<string, number>>();

/**
 * The state as the page has it: the threads it has, unchanged since, by their ids; and the messages of the chats it holds that
 * changed since the version it has (they're whole: a chat's info is small, its messages are what's big).
 */
function delta(state: AppState, page: PageCall, chats: Chats): StateDelta {
  const sent = pages.get(page.id) ?? new Map<string, number>();
  if (!pages.has(page.id)) {
    // A page loaded again: the ones before it are gone.
    if (pages.size >= 4) pages.delete(pages.keys().next().value ?? "");
    pages.set(page.id, sent);
  }
  const threads = state.threads.map((t) => {
    const version = chats.versionOf(t);
    if (version > 0 && sent.get(t.id) === version) return t.id;
    sent.set(t.id, version);
    return t;
  });
  if (sent.size > threads.length) {
    const shown = new Set(state.threads.map((t) => t.id));
    for (const id of sent.keys()) if (!shown.has(id)) sent.delete(id);
  }
  const messages: Record<string, ChatMessages> = {};
  for (const [id, has] of Object.entries(page.holding)) {
    const now = chats.messagesNow(id);
    if (now && now.version !== has) messages[id] = now;
  }
  return { ...state, threads, messages, delta: true };
}

/** A call from no page of the app's (none sent with it): holding nothing. */
const NO_PAGE: PageCall = { id: "", holding: {} };

/** Answers each call by its handler; a state in the answer as a delta of what the page has, with the messages it holds. */
export function serve(handlers: Handlers, chats: Chats): void {
  // A chat's messages the page needs in the frame it's in (shown now, not read ahead: renderer/chatMessages.ts readChatNow).
  // Always answered: the page waits for it.
  ipcMain.on("readChatNow", (event, id: unknown) => {
    doing("readChatNow");
    try {
      event.returnValue = typeof id === "string" ? chats.messagesAtOnce(id) : null;
    } catch (err) {
      console.error("couldn't read a chat:", err);
      event.returnValue = null;
    }
  });
  for (const [method, handler] of Object.entries(handlers)) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the IPC boundary: the page calls by Api's types (renderer/api.ts)
    const answer = handler as (...args: unknown[]) => unknown;
    ipcMain.handle(method, async (_event, args: unknown[], from: PageCall | undefined) => {
      const page = from ?? NO_PAGE;
      doing(method);
      if (from) chats.held(from.holding);
      const result = await answer(...args);
      // What it holds read whole before its delta's made: none awaited between the delta and its answer, which go out in turn.
      if (isState(result)) {
        if (from) await chats.hold(from.holding);
        return delta(result, page, chats);
      }
      if (typeof result === "object" && result !== null && "state" in result && isState(result.state)) {
        if (from) await chats.hold(from.holding);
        return { ...result, state: delta(result.state, page, chats) };
      }
      return result;
    });
  }
}
