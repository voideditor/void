import { useEffect, useState, type ReactNode } from "react";
import { ownsSession, type AppState, type Project } from "../shared/types";
import { useSelection } from "./boardSelection";
import { useConfirm } from "./ConfirmDialog";
import { useOpenIn } from "./fileMenu";
import type { BoardActions, MenuContext, Scope, Statuses } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { goingBack, useBackScroll } from "./moved";
import { renameThread } from "./queries";
import { manyMenuOf, menuOf, openRow, rowDetails } from "./rowMenus";
import { TaskRow, type Row } from "./TaskRow";
import { holdHover } from "./ui/holdHover";

interface Listed {
  state: AppState;
  projects: Project[];
  statuses: Statuses;
  actions: BoardActions;
  /** On a project's board, or a person's page in it; or of every project's (`all`). */
  from: Scope["kind"];
}

/**
 * Sessions as rows (docs/design.md, Task row), on a board and on a person's page alike. Clicked, one opens; ⌘ and ⇧ clicks pick
 * several (no boxes: the user's call, Dec 21), and right-clicking one of those picked acts on them all (manyMenuOf). `drawer`,
 * told every row drawn, top to bottom (what ⇧ picks along), draws them.
 */
export function useSessionRows({ state, projects, statuses, actions, from }: Listed) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const selection = useSelection();
  const confirm = useConfirm();
  const context: Omit<MenuContext, "rename"> = { state, projects, statuses, actions, openIn: useOpenIn() };
  const drawer = (drawn: Row[]) => {
    const keys = [...new Set(drawn.map((r) => r.key))];
    const picked = drawn.filter((r, i) => selection.selected.has(r.key) && drawn.findIndex((d) => d.key === r.key) === i);
    const many = picked.length > 1 ? manyMenuOf(picked, { ...context, rename: () => {} }, confirm) : null;
    const mine = (row: Row) => row.kind === "local" && ownsSession(row.chat, state.accountId);
    // A row's group changed: one of several picked, all of them (yours); else its own.
    const relabelled = (row: Row) => (many && selection.selected.has(row.key) ? picked : [row]).flatMap((r) => (r.kind === "local" && mine(r) ? [r.chat.id] : []));
    return (row: Row) => {
      const own: MenuContext = { ...context, rename: () => setRenaming(row.key) };
      return (
        <TaskRow
          key={row.key}
          row={row}
          // One of several picked: what's done to them all; else its own.
          menu={many && selection.selected.has(row.key) ? many : menuOf(row, own, from)}
          renaming={renaming === row.key}
          selected={selection.selected.has(row.key)}
          onRenamed={(title) => {
            setRenaming(null);
            renameThread(row.key, title);
          }}
          onOpen={(e) => {
            if (e && selection.pick(keys, row.key, e)) return;
            openRow(row, own);
          }}
          {...rowDetails(row, own)}
          relabel={mine(row) ? { labels: labelsOf(state), onChange: (id) => setLabel(relabelled(row), id) } : undefined}
        />
      );
    };
  };
  return { drawer, letGo: selection.letGo };
}

/** How many of a page's sessions show at first, and how many more each See more shows (the user's call, Dec 22: "50 more chats at a time"). */
const PAGE = 50;

/** How many fifties each list showed as it was left, by its page's key. */
const leftWith = new Map<string, number>();

/**
 * All of a person's sessions, on their page (`page`, its key): fifty, then fifty more with each See more. Back to it from one
 * of them, it's as it was left: as many, scrolled where it was.
 */
export function SessionList({ page, rows, empty, ...listed }: Listed & { page: string; rows: Row[]; empty: ReactNode }) {
  const [pages, setPages] = useState(() => (goingBack() && leftWith.get(page)) || 1);
  useEffect(() => void leftWith.set(page, pages), [page, pages]);
  const scroll = useBackScroll(page);
  const { drawer, letGo } = useSessionRows(listed);
  const drawn = rows.slice(0, pages * PAGE);
  const draw = drawer(drawn);
  if (rows.length === 0) return empty;
  return (
    <div ref={scroll.ref} className="kanban-scroll" onScroll={scroll.onScroll} onClick={(e) => e.target === e.currentTarget && letGo()}>
      <div className="kanban-tasks session-list">
        {drawn.map((row) => draw(row))}
        {rows.length > drawn.length && <SeeMore onClick={() => setPages(pages + 1)} />}
      </div>
    </div>
  );
}

/** Under rows, for more of them: a row as tall as theirs, its words in --muted where their titles start, as the sidebar's. */
function SeeMore({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="list-item kanban-more" onClick={(e) => { holdHover(e); onClick(); }}>
      <span className="label">See more</span>
    </button>
  );
}
