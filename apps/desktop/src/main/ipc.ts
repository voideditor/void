import { BrowserWindow, ipcMain } from "electron";
import type { Api, AppState, Events, StateDelta, Thread } from "../shared/types";

/** How the main process answers each of the page's calls (shared/types.ts Api): the same, its promise optional. */
export type Handlers = { [K in keyof Api]: (...args: Parameters<Api[K]>) => ReturnType<Api[K]> | Awaited<ReturnType<Api[K]>> };

/** The app's window: there's one, made again only once it's closed. */
export const appWindow = (): BrowserWindow | null => BrowserWindow.getAllWindows()[0] ?? null;

/** Tells the page something it didn't ask for. */
export function emit<E extends keyof Events>(event: E, ...args: Events[E]): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.webContents.isDestroyed()) win.webContents.send(event, ...args);
}

/** The states loadState made: an answer with one sends only the threads the page doesn't have. */
const states = new WeakSet();
export function stateAnswer(state: AppState): AppState {
  states.add(state);
  return state;
}
const isState = (value: unknown): value is AppState => typeof value === "object" && value !== null && states.has(value);

/**
 * Each page's threads, as sent to it, by version, by page (a page makes its id as it loads, so a reload starts afresh).
 * Answers go out in the order they're made, so the page has what this says by the time it reads an answer that counts on it.
 */
const pages = new Map<string, Map<string, number>>();

function delta(state: AppState, page: string, versionOf: (thread: Thread) => number): StateDelta {
  const sent = pages.get(page) ?? new Map<string, number>();
  if (!pages.has(page)) {
    // A page loaded again: the ones before it are gone.
    if (pages.size >= 4) pages.delete(pages.keys().next().value ?? "");
    pages.set(page, sent);
  }
  const threads = state.threads.map((t) => {
    const version = versionOf(t);
    if (version > 0 && sent.get(t.id) === version) return t.id;
    sent.set(t.id, version);
    return t;
  });
  if (sent.size > threads.length) {
    const shown = new Set(state.threads.map((t) => t.id));
    for (const id of sent.keys()) if (!shown.has(id)) sent.delete(id);
  }
  return { ...state, threads, delta: true };
}

/** Answers each call by its handler; a state in the answer as a delta of what the page has. */
export function serve(handlers: Handlers, versionOf: (thread: Thread) => number): void {
  for (const [method, handler] of Object.entries(handlers)) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the IPC boundary: the page calls by Api's types (renderer/api.ts)
    const answer = handler as (...args: unknown[]) => unknown;
    ipcMain.handle(method, async (_event, args: unknown[], page: string) => {
      const result = await answer(...args);
      if (isState(result)) return delta(result, page, versionOf);
      if (typeof result === "object" && result !== null && "state" in result && isState(result.state)) return { ...result, state: delta(result.state, page, versionOf) };
      return result;
    });
  }
}
