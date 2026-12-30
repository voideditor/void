import { useMemo, type ReactNode } from "react";
import type { ThreadInfo } from "../shared/types";
import { draggedChat, rowTarget, useDropTarget, type Dragged } from "./sessionDrag";
import { agentsOf, type Nested, type Row } from "./TaskRow";

/* A session's rows dragged and dropped on, in the sidebar and on a board alike (docs/design.md, Moving sessions). */

/** A row's chat, if it's one to drag, or drop on: here, and under way. */
const chatOf = (row: Row): ThreadInfo | null => (row.kind === "local" && !row.chat.unassigned && !row.chat.making ? row.chat : null);

/** The chats of the agents under a row, at any depth. */
const chatsUnder = (row: Row): ThreadInfo[] => agentsOf(row).flatMap((agent) => (agent.kind === "local" ? [agent.chat, ...chatsUnder(agent)] : []));

/** What a row of yours is dragged as (`from`, the list it's in), its icon as it has it: none for one that isn't to drag. */
export function dragOf(row: Row, from: "row" | "board", icon: ReactNode): Dragged | null {
  const chat = chatOf(row);
  return chat && draggedChat({ from, id: chat.id, label: row.title, icon, parentId: chat.parentId, projectId: chat.projectId }, chatsUnder(row));
}

/**
 * A chat's row and the rows under it (while they're shown): where a drag can end (sessionDrag.tsx), one place, lit whole as
 * it's over any of them but one nested in it, which is its own (the user's call, Dec 23: "visually show it as being draggable
 * into another nest group"). Another chat of yours in its project dropped there goes under this one, or switches places with it.
 * `takes`: whether it's yours, so one to drop on.
 */
export function SessionDrop({ row, from, takes = true, children }: { row: Row; from: "row" | "board"; takes?: boolean; children: ReactNode }) {
  const own = takes ? chatOf(row) : null;
  const [id, projectId, over] = [own?.id, own?.projectId ?? null, own?.parentId ?? null];
  const target = useMemo(() => (id ? rowTarget({ chat: id, projectId, over }) : null), [id, projectId, over]);
  const drop = useDropTarget(`${from}:${row.key}`, target);
  return (
    <div className="session-rows" {...drop}>
      {children}
    </div>
  );
}

/** A board's rows (`drawn`, TaskRow.tsx nested), each with those under it a place to drop on, if it's yours (`takes`). */
export function dropRows(drawn: readonly Nested[], takes: (row: Row) => boolean, draw: (at: Nested) => ReactNode): ReactNode[] {
  let next = 0;
  const from = (depth: number): ReactNode[] => {
    const all: ReactNode[] = [];
    for (let at = drawn[next]; at && at.depth >= depth; at = drawn[next]) {
      next++;
      all.push(
        <SessionDrop key={at.row.key} row={at.row} from="board" takes={takes(at.row)}>
          {draw(at)}
          {from(at.depth + 1)}
        </SessionDrop>,
      );
    }
    return all;
  };
  return from(0);
}
