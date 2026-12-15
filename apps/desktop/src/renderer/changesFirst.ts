import { useLayoutEffect } from "react";
import { flushSync } from "react-dom";
import type { Thread } from "../shared/types";
import { commitsQuery, diffQuery } from "./DiffView";
import { queryClient, statusQuery, useProjectStatus } from "./queries";
import type { Shell } from "./shell";
import { openSide } from "./sideTabs";

/** A worktree's changes and its commits, as its Changes tab shows them: read before it's drawn, so it's drawn whole. */
export const readChanges = (cwd: string) => Promise.all([queryClient.ensureQueryData(diffQuery(cwd, "all")), queryClient.ensureQueryData(commitsQuery(cwd))]);

/** Whether a project's worktree has changes, as its status (read already) counts them: a task's chat there opens with them beside it. */
function changed(projectId: string | null, cwd: string | null): cwd is string {
  const total = cwd && projectId ? queryClient.getQueryData(statusQuery(projectId).queryKey)?.[cwd]?.total : undefined;
  return !!total && total.added + total.removed > 0;
}

/** A task's changes read as its row's reached (pointed at, or by the keyboard): opened, its page shows with them at once. */
export function readChangesOf(projectId: string | null, cwd: string | null): void {
  if (changed(projectId, cwd)) void readChanges(cwd).catch(() => {});
}

/**
 * `open` (a task's chat shown), once the changes that open beside it are read (useChangesFirst), so its page shows with them
 * whole from its first frame, never "0 files" first; not waiting long for a slow read (they come in after).
 */
export function whenChangesRead(chat: Thread, open: () => void): void {
  const cwd = chat.worktreePath;
  const read = (key: readonly unknown[]) => queryClient.getQueryData(key) !== undefined;
  if (!changed(chat.projectId, cwd) || (read(diffQuery(cwd, "all").queryKey) && read(commitsQuery(cwd).queryKey))) return open();
  void Promise.race([readChanges(cwd), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(open));
}

/**
 * A task's chat with changes (its branch's lines since it left its base, as its tab counts them) opens with them beside it,
 * its Changes tab shown, the first time it's shown; the column's as it's left from then on.
 */
export function useChangesFirst(shell: Shell) {
  const statuses = useProjectStatus(shell.task?.projectId ?? null);
  const total = shell.cwd ? statuses?.[shell.cwd]?.total : undefined;
  const changed = !!total && total.added + total.removed > 0;
  // The shown tab's own column (an agent's, on its tab), never another's.
  const fresh = !!shell.thread && !(shell.sideKey in shell.sides);
  const { openBeside, cwd } = shell;
  // Before it's drawn: the tab shows with its column from its first frame, never a frame without it in between; its
  // changes read at once (the column's row for their totals kept meanwhile).
  useLayoutEffect(() => {
    if (!changed || !fresh) return;
    if (cwd) void readChanges(cwd).catch(() => {});
    openBeside((panes) => openSide(panes, "changes"));
  }, [changed, fresh, openBeside, cwd]);
}
