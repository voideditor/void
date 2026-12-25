import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { ownsSession, type AppState, type Bot, type Project } from "../shared/types";
import { BotRow } from "./BoardRows";
import { useSelection } from "./boardSelection";
import { useConfirm } from "./ConfirmDialog";
import { useOpenIn } from "./fileMenu";
import type { BoardActions, MenuContext, Scope, Statuses } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { goingBack, useBackScroll } from "./moved";
import { changeBot, renameThread } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { botMenuOf, manyMenuOf, menuOf, openRow, rowDetails } from "./rowMenus";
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
 * What draws sessions as rows, a session's by its own name and a bot's by the bot's (its `place`, its project's, on every
 * project's board): told every session drawn, top to bottom, what ⇧ picks along.
 */
export type Drawer = (drawn: Row[]) => { session: (row: Row) => ReactNode; bot: (bot: Bot, row: Row | undefined, place: string | null) => ReactNode };

/**
 * Sessions as rows (docs/design.md, Task row), on a board and on a person's page alike. Clicked, one opens; ⌘ and ⇧ clicks pick
 * several (no boxes: the user's call, Dec 21), and right-clicking one of those picked acts on them all (manyMenuOf).
 */
export function useSessionRows({ state, projects, statuses, actions, from }: Listed) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const selection = useSelection();
  const confirm = useConfirm();
  const context: MenuContext = { state, projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const drawer: Drawer = (drawn) => {
    const keys = [...new Set(drawn.map((r) => r.key))];
    const picked = drawn.filter((r, i) => selection.selected.has(r.key) && drawn.findIndex((d) => d.key === r.key) === i);
    const many = picked.length > 1 ? manyMenuOf(picked, context, confirm) : null;
    const mine = (row: Row) => row.kind === "local" && ownsSession(row.chat, state.accountId);
    // A row's group changed: one of several picked, all of them (yours); else its own.
    const relabelled = (row: Row) => (many && selection.selected.has(row.key) ? picked : [row]).flatMap((r) => (r.kind === "local" && mine(r) ? [r.chat.id] : []));
    const told = (row: Row) => ({ row, ...rowDetails(row, context), relabel: mine(row) ? { labels: labelsOf(state), onChange: (id: string | null) => setLabel(relabelled(row), id) } : undefined });
    // Picked with others, a row's menu is what's done to them all; else its own (`menu`). A click opens it (`open`), or picks it.
    const handled = (key: string | undefined, menu: MenuEntry[], open: () => void) => {
      const selected = key !== undefined && selection.selected.has(key);
      const onOpen = (e?: MouseEvent) => {
        if (!(e && key && selection.pick(keys, key, e))) open();
      };
      return { selected, menu: (selected && many) || menu, onOpen };
    };
    // Its name typed over in place, then kept (`rename`).
    const named = (id: string, rename: (name: string) => void) => ({
      renaming: renaming === id,
      onRenamed: (name: string | null) => {
        setRenaming(null);
        if (name) rename(name);
      },
    });
    return {
      session: (row) => <TaskRow key={row.key} {...told(row)} {...handled(row.key, menuOf(row, context, from), () => openRow(row, context))} {...named(row.key, (title) => renameThread(row.key, title))} />,
      bot: (bot, row, place) => (
        <BotRow key={bot.id} bot={bot} place={place} told={row && told(row)} {...handled(row?.key, botMenuOf(bot, row, context), () => actions.openBot(bot))} {...named(bot.id, (name) => changeBot(bot.id, { name }))} />
      ),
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
        {drawn.map(draw.session)}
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
