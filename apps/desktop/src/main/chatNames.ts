import { NEW_TAB } from "../shared/newChat";
import type { Worktree } from "../shared/types";
import { nameTask } from "./ai";
import { store } from "./data";
import { stateChanged } from "./state";
import { nameBranch } from "./taskLife";

export { NEW_TAB };

/**
 * A task named by the model (ai.ts nameTask) in place of `was`, its first line: unless it's been renamed since. The new
 * worktree made for it, on a branch named after its first line, its branch named after the model's name then (nameBranch):
 * first, so the page's told of both at once, and draws them in one go.
 *
 * Asked for as the chat's made. Waiting till its reply's under way made the first word come 0.2 s sooner, and was undone for
 * privacy (the user's call, Dec 22): the first message could go to a model it was never sent to (the default or a provider
 * changed meanwhile, the reply stopped as it started, the message withdrawn or replaced). To wait again, ask only the very
 * model the message was sent to, and check it's still the chat's message right up to the renaming.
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
