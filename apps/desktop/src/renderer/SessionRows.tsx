import { useState, type ReactNode } from "react";
import { ownsSession, type AppState, type Project } from "../shared/types";
import { teammateOf } from "./BoardSections";
import { useSelection } from "./boardSelection";
import { useConfirm } from "./ConfirmDialog";
import { useOpenIn } from "./fileMenu";
import type { BoardActions, Scope, Statuses } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { renameThread } from "./queries";
import { manyMenuOf, menuOf, openRow, rowDetails, type RowsContext } from "./rowMenus";
import { dragFrom } from "./sessionDrag";
import { dragOf, dropRows } from "./SessionDrop";
import { RowState, TaskRow, type Nested, type Row } from "./TaskRow";

/** What draws a list's rows, told every one drawn on the board, top to bottom, none folded away under another (what ⇧ picks along). */
export type Drawer = (drawn: Nested[]) => (list: Nested[]) => ReactNode;

/**
 * A board's sessions as rows (docs/design.md, Task row), the agents under each under its own (TaskRow.tsx nested), each picked,
 * renamed and opened alike. Clicked, one opens; ⌘ and ⇧ clicks pick several (no boxes: the user's call, Dec 21), and
 * right-clicking one of those picked acts on them all (manyMenuOf).
 */
export function useSessionRows({ state, projects, statuses, actions, scope }: { state: AppState; projects: Project[]; statuses: Statuses; actions: BoardActions; scope: Scope["kind"] }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const selection = useSelection();
  const confirm = useConfirm();
  const context: RowsContext = { state, accountId: state.accountId, labels: labelsOf(state), projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const drawer: Drawer = (drawn) => {
    const rows = drawn.map(({ row }) => row);
    const picked = rows.filter((r) => selection.selected.has(r.key));
    const many = picked.length > 1 ? manyMenuOf(picked, context, confirm) : null;
    const mine = (row: Row) => row.kind === "local" && ownsSession(row.chat, state.accountId);
    // A row's group changed: one of several picked, all of them (yours); else its own.
    const relabelled = (row: Row) => (many && selection.selected.has(row.key) ? picked : [row]).flatMap((r) => (r.kind === "local" && mine(r) ? [r.chat.id] : []));
    const draw = ({ row, ...level }: Nested) => drawRow({ row, ...level }, rowDetails(row, context, level.open));
    const drawRow = ({ row, ...level }: Nested, details: ReturnType<typeof rowDetails>) => (
      <TaskRow
        key={row.key}
        row={row}
        {...level}
        person={teammateOf(state, row)?.name ?? null}
        // One of several picked: what's done to them all; else its own.
        menu={many && selection.selected.has(row.key) ? many : menuOf(row, context, scope)}
        renaming={renaming === row.key}
        selected={selection.selected.has(row.key)}
        onRenamed={(title) => {
          setRenaming(null);
          renameThread(row.key, title);
        }}
        onOpen={(e) => {
          if (e && selection.pick(rows.map((r) => r.key), row.key, e)) return;
          openRow(row, context);
        }}
        {...details}
        canRetrigger={mine(row)}
        relabel={mine(row) ? { labels: context.labels, onChange: (id) => setLabel(relabelled(row), id) } : undefined}
        drag={mine(row) ? dragFrom(dragOf(row, "board", <RowState row={row} changed={details.changed} className="row-mark" />)) : undefined}
      />
    );
    return (list) => dropRows(list, mine, draw);
  };
  return { drawer, letGo: selection.letGo, context };
}
