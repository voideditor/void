import { useState, type ReactNode } from "react";
import { ownsSession, type AppState, type Project } from "../shared/types";
import { useSelection } from "./boardSelection";
import { botOf } from "./BoardSections";
import { useConfirm } from "./ConfirmDialog";
import { useOpenIn } from "./fileMenu";
import type { BoardActions, MenuContext, Statuses } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { renameThread } from "./queries";
import type { Who } from "./RowPeople";
import { manyMenuOf, menuOf, openRow, rowDetails } from "./rowMenus";
import { TaskRow, type Row } from "./TaskRow";
import { holdHover } from "./ui/holdHover";

/** Draws a row in `place` (a card's, Pinned): one session can be in two, and only the one its menu renames becomes a field. */
export type DrawRow = (row: Row, place: string, who?: Who | null) => ReactNode;

interface Listed {
  state: AppState;
  projects: Project[];
  statuses: Statuses;
  actions: BoardActions;
  /** Where they're listed: a project's board, every project's, or a person's or a bot's page. */
  from: "project" | "all" | "page";
}

/**
 * Sessions as rows, wherever they're listed (docs/design.md, Task row): on the board's cards, in Pinned, on a person's or a
 * bot's page. Clicked, one opens; ⌘ and ⇧ clicks pick several (no boxes: the user's call, Dec 21), and right-clicking one of
 * those picked acts on them all (manyMenuOf). `drawer`, told every row drawn, top to bottom (what ⇧ picks along), draws them.
 */
export function useSessionRows({ state, projects, statuses, actions, from }: Listed) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const selection = useSelection();
  const confirm = useConfirm();
  const context: Omit<MenuContext, "rename"> = { state, projects, statuses, actions, openIn: useOpenIn() };
  const drawer = (drawn: Row[]): DrawRow => {
    const keys = [...new Set(drawn.map((r) => r.key))];
    const picked = drawn.filter((r, i) => selection.selected.has(r.key) && drawn.findIndex((d) => d.key === r.key) === i);
    const many = picked.length > 1 ? manyMenuOf(picked, { ...context, rename: () => {} }, confirm) : null;
    const mine = (row: Row) => row.kind === "local" && ownsSession(row.chat, state.accountId);
    // A row's group changed: one of several picked, all of them (yours); else its own.
    const relabelled = (row: Row) => (many && selection.selected.has(row.key) ? picked : [row]).flatMap((r) => (r.kind === "local" && mine(r) ? [r.chat.id] : []));
    return (row, place, who = null) => {
      const at = `${place} ${row.key}`;
      const own: MenuContext = { ...context, rename: () => setRenaming(at) };
      return (
        <TaskRow
          key={row.key}
          row={row}
          who={who}
          // One of several picked: what's done to them all; else its own.
          menu={many && selection.selected.has(row.key) ? many : menuOf(row, own, from)}
          renaming={renaming === at}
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

/** Whose a session is, on a list of everyone's: a bot, or who made it. */
export function whoseOf(state: AppState, row: Row): Who | null {
  const bot = botOf(state, row);
  if (bot) return { name: bot.name, bot: bot.id };
  const name = row.kind === "remote" ? row.task.creatorName : (row.chat.creator?.name ?? state.cloud.me?.name);
  return name ? { name } : null;
}

/** How many of a page's sessions show at first, and how many more each See more shows (the user's call, Dec 22: "50 more chats at a time"). */
const PAGE = 50;

/** All of a person's or a bot's sessions, on its page: fifty, then fifty more with each See more. */
export function SessionList({ rows, empty, ...listed }: Listed & { rows: Row[]; empty: ReactNode }) {
  const [pages, setPages] = useState(1);
  const { drawer, letGo } = useSessionRows(listed);
  const drawn = rows.slice(0, pages * PAGE);
  const draw = drawer(drawn);
  if (rows.length === 0) return empty;
  return (
    <div className="kanban-scroll" onClick={(e) => e.target === e.currentTarget && letGo()}>
      <div className="kanban-tasks session-list">
        {drawn.map((row) => draw(row, "page"))}
        {rows.length > drawn.length && <SeeMore label="See more" onClick={() => setPages(pages + 1)} />}
      </div>
    </div>
  );
}

/** Under rows, for the rest of them: a row as tall as theirs, its words in --muted where their titles start, as the sidebar's. */
export function SeeMore({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="list-item kanban-more" onClick={(e) => { holdHover(e); onClick(); }}>
      <span className="label">{label}</span>
    </button>
  );
}
