import { useLayoutEffect, useRef } from "react";
import { flushSync } from "react-dom";
import type { Thread } from "../shared/types";
import { commitsQuery, diffQuery } from "./DiffView";
import { queryClient, statusQuery, useProjectStatus } from "./queries";
import type { Shell } from "./shell";
import { chooseSide, openSide } from "./sideTabs";

/** A worktree's changes and its commits, as its Changes tab shows them: read before it's drawn, so it's drawn whole. */
export const readChanges = (cwd: string) => Promise.all([queryClient.ensureQueryData(diffQuery(cwd, "all")), queryClient.ensureQueryData(commitsQuery(cwd))]);
const isRead = (cwd: string) => [diffQuery(cwd, "all").queryKey, commitsQuery(cwd).queryKey].every((key) => queryClient.getQueryData(key) !== undefined);

type Lines = { added: number; removed: number };
/** New agents' (a task's +) lines as they're made with them, by chat: their task's, copied (shell.ts addAgent). */
const bornWith = new Map<string, Lines>();
/** A new agent's lines as it's made: they don't open its column (it shows first without it); what it changes after does. */
export const madeWith = (chatId: string, lines: Lines): void => void bornWith.set(chatId, lines);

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
 * `open` (a task's chat shown, its column `fresh`: not shown yet), once the changes that open beside it are read
 * (useChangesFirst), so its page shows with them whole from its first frame, never "0 files" first; not waiting long for a
 * slow read (they come in after).
 */
export function whenChangesRead(chat: Thread, open: () => void, fresh: boolean): void {
  const cwd = chat.worktreePath;
  if (!fresh || !changed(chat.projectId, cwd) || isRead(cwd)) return open();
  void Promise.race([readChanges(cwd), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(open));
}

/**
 * A task's chat with changes (its branch's lines since it left its base: All changes') opens with them beside it,
 * its Changes tab shown, the first time it's shown (in its column's bottom half, in the new tab's place, under its board), or
 * as they come (a new agent's, not those it's made with: madeWith);
 * the column's as it's left from then on.
 */
export function useChangesFirst(shell: Shell) {
  const statuses = useProjectStatus(shell.task?.projectId ?? null);
  const total = shell.cwd ? statuses?.[shell.cwd]?.total : undefined;
  const born = shell.thread && bornWith.get(shell.thread.id);
  const changed = !!total && total.added + total.removed > 0 && !(born && born.added === total.added && born.removed === total.removed);
  // The shown tab's own column (an agent's, on its tab), never another's: one never changed, or changed only off screen.
  const fresh = !!shell.thread && (!(shell.sideKey in shell.sides) || shell.sides[shell.sideKey]?.offScreen === true);
  const { openBeside, cwd, sideKey } = shell;
  // The tab last shown without changes: those it has after came as it was shown.
  const without = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!fresh || !cwd) return;
    if (!changed) {
      without.current = sideKey;
      return;
    }
    // In the column's bottom half, in its new tab's place (under its board), if it has one there; else a tab of its own.
    const open = () =>
      openBeside((panes) => {
        const spot = panes.low?.side.find((t) => t.kind === "new");
        return spot ? chooseSide(panes, spot.key, "changes") : openSide(panes, "changes");
      });
    // As it's shown: before it's drawn, its column there from its first frame, never a frame without it in between (its
    // changes read as it was picked: whenChangesRead; else at once).
    if (without.current !== sideKey || isRead(cwd)) {
      if (!isRead(cwd)) void readChanges(cwd).catch(() => {});
      return open();
    }
    // As they come: once they're read, whole, never "0 files" first.
    let live = true;
    void readChanges(cwd)
      .catch(() => {})
      .finally(() => live && flushSync(open));
    return () => {
      live = false;
    };
  }, [changed, fresh, openBeside, cwd, sideKey]);
}
