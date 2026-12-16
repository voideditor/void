import { powerSaveBlocker } from "electron";
import { replyingThreads } from "./ai";
import { runningSubagents } from "./backgroundChats";
import { dataFile } from "./data";
import type { Handlers } from "./ipc";
import { pendingRequests } from "./requests";

/**
 * Settings › Toggles' While agents are running, Caffeinate or Don’t caffeinate (caffeinate.json; Caffeinate unless it's set
 * otherwise): caffeinating, the computer doesn't sleep on its own while an agent's at work, as `caffeinate` keeps a Mac
 * awake (its screen still sleeps; a closed lid still sleeps it). An agent's at work while its reply's going and not waiting
 * on the user, or a background agent of its is; looked at again (keepAwake) as replies start and end, the user's asked
 * something or answers, and background agents start and end.
 */
const settings = dataFile<{ on?: boolean }>("caffeinate.json", () => ({}));
let on = false;
/** The power save blocker held, while one is. */
let blocker: number | null = null;

function working(): boolean {
  const waiting = new Set(pendingRequests().map((r) => r.threadId));
  return replyingThreads().some((id) => !waiting.has(id)) || Object.keys(runningSubagents()).length > 0;
}

/** Held while it's on and an agent's at work, let go as soon as either isn't. */
export function keepAwake(): void {
  const awake = on && working();
  if (awake && blocker === null) blocker = powerSaveBlocker.start("prevent-app-suspension");
  if (!awake && blocker !== null) {
    powerSaveBlocker.stop(blocker);
    blocker = null;
  }
}

export async function caffeinateHandlers() {
  on = (await settings.read()).on !== false;
  return {
    getCaffeinate: () => on,
    setCaffeinate: async (next) => {
      on = (await settings.change((saved) => ({ ...saved, on: next }))).on !== false;
      keepAwake();
      return on;
    },
  } satisfies Partial<Handlers>;
}
