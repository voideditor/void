import type { Worktree } from "../shared/types";
import { nameTask } from "./ai";
import { store } from "./data";
import { stateChanged } from "./state";
import { nameBranch } from "./taskLife";

/**
 * A new tab's name till its first message names it (threads.ts saveAgent; the user's call, Dec 22: tabs "all get the name of
 * their session", never Agent 1), as a session has its first line till the model names it.
 */
export const NEW_TAB = "New session";

/**
 * A task named by the model (ai.ts nameTask) in place of `was`, its first line: unless it's been renamed since. The new
 * worktree made for it, on a branch named after its first line, its branch named after the model's name then (nameBranch):
 * first, so the page's told of both at once, and draws them in one go.
 */
export async function nameByModel(threadId: string, was: string, text: string, worktree: Worktree | null): Promise<void> {
  const name = await nameTask(text);
  if (!name || name === was) return;
  const renamed = await store
    .update(threadId, (thread) => {
      if (thread.title !== was) return false;
      thread.title = name;
      return true;
    })
    .catch(() => false);
  if (!renamed) return;
  if (worktree) await nameBranch(worktree, name).catch((err: unknown) => console.error("couldn't name a task's branch after it:", err));
  stateChanged();
}

/** A tab named by its first message, as a task is (nameByModel): on a branch of its own, that branch too, never its session's. */
export async function nameTab(threadId: string, text: string): Promise<void> {
  const tab = await store.thread(threadId);
  if (!tab) return;
  const path = tab.worktreePath;
  const own = path && (await store.layout()).branches[path] ? { path, label: tab.worktreeLabel, branch: tab.worktreeLabel, isMain: false } : null;
  await nameByModel(threadId, tab.title, text, own);
}
