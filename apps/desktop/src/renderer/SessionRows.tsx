import { useState, type ReactNode } from "react";
import { ownsSession, type AppState, type Project } from "../shared/types";
import type { ShownList } from "./BoardSections";
import { useSelection } from "./boardSelection";
import { useConfirm } from "./ConfirmDialog";
import { useOpenIn } from "./fileMenu";
import type { BoardActions, MenuContext, Scope, Statuses } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { renameThread } from "./queries";
import { manyMenuOf, menuOf, openRow, rowDetails } from "./rowMenus";
import { TaskRow, type Row } from "./TaskRow";

/** What draws a person's sessions, told every row drawn, top to bottom (what ⇧ picks along). */
export type Drawer = (drawn: Row[]) => (list: ShownList) => ReactNode;

/**
 * A board's sessions as rows (docs/design.md, Task row). Clicked, one opens; ⌘ and ⇧ clicks pick several (no boxes: the user's
 * call, Dec 21), and right-clicking one of those picked acts on them all (manyMenuOf).
 */
export function useSessionRows({ state, projects, statuses, actions, scope }: { state: AppState; projects: Project[]; statuses: Statuses; actions: BoardActions; scope: Scope["kind"] }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const selection = useSelection();
  const confirm = useConfirm();
  const context: MenuContext = { state, projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const drawer: Drawer = (drawn) => {
    const keys = drawn.map((r) => r.key);
    const picked = drawn.filter((r) => selection.selected.has(r.key));
    const many = picked.length > 1 ? manyMenuOf(picked, context, confirm) : null;
    const mine = (row: Row) => row.kind === "local" && ownsSession(row.chat, state.accountId);
    // A row's group changed: one of several picked, all of them (yours); else its own.
    const relabelled = (row: Row) => (many && selection.selected.has(row.key) ? picked : [row]).flatMap((r) => (r.kind === "local" && mine(r) ? [r.chat.id] : []));
    // A person's, the first `shown` (their part's See more has the rest).
    return ({ rows, shown, person, own }) =>
      rows.slice(0, shown).map((row) => (
        <TaskRow
          key={row.key}
          row={row}
          person={own ? null : (person?.name ?? null)}
          // One of several picked: what's done to them all; else its own.
          menu={many && selection.selected.has(row.key) ? many : menuOf(row, context, scope)}
          renaming={renaming === row.key}
          selected={selection.selected.has(row.key)}
          onRenamed={(title) => {
            setRenaming(null);
            renameThread(row.key, title);
          }}
          onOpen={(e) => {
            if (e && selection.pick(keys, row.key, e)) return;
            openRow(row, context);
          }}
          {...rowDetails(row, context)}
          relabel={mine(row) ? { labels: labelsOf(state), onChange: (id) => setLabel(relabelled(row), id) } : undefined}
        />
      ));
  };
  return { drawer, letGo: selection.letGo };
}
