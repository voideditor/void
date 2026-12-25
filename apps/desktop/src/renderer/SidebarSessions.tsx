import { replaceEqualDeep, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ownsSession, type AppState, type Project, type ThreadInfo } from "../shared/types";
import { useOpenIn } from "./fileMenu";
import { toggleSession, useFoldedSessions } from "./foldedSessions";
import { rowsOf, type BoardActions, type MenuContext, type Statuses } from "./Kanban";
import { RowGroup } from "./GroupMenu";
import { labelsOf, setLabel } from "./labels";
import { NameInput } from "./NameInput";
import { ownsRow } from "./openProjects";
import { renameThread, statusQuery } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { menuOf, openRow, rowDetails, viewOnBoard } from "./rowMenus";
import { seenBeside } from "./seen";
import { dragFrom, draggedChat, rowTarget, useDropTarget, type Dragged } from "./sessionDrag";
import { RenameRow, Row } from "./SidebarRow";
import { reachRow, RowState, useTeammatePrs, type Row as TaskRowData } from "./TaskRow";
import { holdHover } from "./ui/holdHover";

declare module "react" {
  interface CSSProperties {
    /** How many levels down a row's chat is (a session's own, 0): it's that many in (styles.css). */
    "--depth"?: number;
  }
}

/** How many of a project's tasks show at a time; See more shows as many again. */
const PAGE = 10;
const NO_STATUSES: Statuses = {};
const NO_ROWS: TaskRowData[] = [];

/** My sessions, in board order (newest written to first), each with the rows of the agents under it (Kanban rowsOf). */
export function useSessions(board: AppState, project: Project, thread: ThreadInfo | null, open: boolean) {
  const statuses = useQuery({ ...statusQuery(project.id), enabled: open }).data ?? NO_STATUSES;
  // Pull requests as GitHub has them, for the user's tasks on another computer (the only shared ones listed here).
  const prs = useTeammatePrs(board, open ? [project] : [], false);
  // The task shown seen, its dot never blue for the frames till that's saved (as on its board).
  const seen = useMemo(() => (open ? seenBeside(board, thread) : null), [open, board, thread]);
  const rows = useMemo(() => (seen ? rowsOf(seen, "project", [project], { statuses, prs }).filter((row) => ownsRow(row, seen.accountId)) : NO_ROWS), [seen, project, statuses, prs]);
  return { rows: useSameRows(rows), statuses, seen };
}

/**
 * `rows`, made anew with each state, each the same object as it was while it says the same: a change elsewhere doesn't draw it
 * again (RowTree).
 */
function useSameRows(rows: TaskRowData[]): TaskRowData[] {
  const [last, setLast] = useState({ rows, same: rows });
  if (last.rows === rows) return last.same;
  const same = replaceEqualDeep(last.same, rows);
  setLast({ rows, same });
  return same;
}

const agentsOf = (row: TaskRowData): TaskRowData[] => (row.kind === "local" ? row.agents : []);

/** The chats of the agents under a row, at any depth. */
const chatsUnder = (row: TaskRowData): ThreadInfo[] => agentsOf(row).flatMap((agent) => (agent.kind === "local" ? [agent.chat, ...chatsUnder(agent)] : []));

/** Whether `chat` is one of `rows`' or under one, at any depth. */
const holds = (rows: readonly TaskRowData[], chat: string): boolean => rows.some((row) => row.key === chat || holds(agentsOf(row), chat));

/** What a project's rows share, drawn at any depth: what their menus act with, which are folded, which is marked, which renamed. */
type Tree = { context: MenuContext; folded: ReadonlySet<string>; marked: string | null; renaming: string | null; setRenaming: (key: string | null) => void };

/**
 * A project's sessions (useSessions), under its row while it's opened out, each with the agents under it, a level in for each
 * level down, at any depth (the user's call, Dec 24: "should allow nesting infinitely deep, not just shallow"), unless they're
 * folded away (its arrow: foldedSessions.ts). PAGE sessions at a time, See more for the next. The chat shown marked (`shown`,
 * in the session shown, `current`): its own row, or, folded away, the nearest one over it that's drawn; a chat with no row
 * (a side chat), its session's. In view: the list goes as far as it, and is scrolled to it as it's shown.
 */
export function ProjectTasks({ board, project, rows, statuses, current, shown, actions }: { board: AppState; project: Project; rows: TaskRowData[]; statuses: Statuses; current: string | null; shown: string | null; actions: BoardActions }) {
  const [pages, setPages] = useState(1);
  const at = rows.findIndex((row) => row.key === current);
  if (at >= pages * PAGE) setPages(Math.floor(at / PAGE) + 1);
  const [renaming, setRenaming] = useState<string | null>(null);
  const { accountId } = board;
  const labels = labelsOf(board);
  const openIn = useOpenIn();
  const context = useMemo((): MenuContext => ({ accountId, labels, projects: [project], statuses, actions, openIn, rename: setRenaming }), [accountId, labels, project, statuses, actions, openIn]);
  const list = useRef<HTMLDivElement>(null);
  const folded = useFoldedSessions();
  const marked = shown !== null && holds(rows, shown) ? shown : current;
  useLayoutEffect(() => {
    if (current) list.current?.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }, [current, shown]);
  const tree = useMemo((): Tree => ({ context, folded, marked, renaming, setRenaming }), [context, folded, marked, renaming]);
  return (
    <div ref={list} className="project-tasks">
      {rows.slice(0, pages * PAGE).map((row) => <RowTree key={row.key} row={row} session={row.key} depth={0} tree={tree} />)}
      {rows.length > pages * PAGE && <Row label="See more" className="see-more" onClick={(e) => { if (e) holdHover({ ...e, currentTarget: e.currentTarget.closest(".row") }); setPages(pages + 1); }} />}
    </div>
  );
}

/**
 * A chat's row and the rows of the agents under it while they're shown (each its own RowTree, a level in), its session's `session`.
 * Drawn again only as it changes, or what the project's rows share does (`tree`): a sidebar has a hundred or more, each with three
 * menus of its own, and the app's state changes many times a reply.
 */
const RowTree = memo(function RowTree({ row, session, depth, tree }: { row: TaskRowData; session: string; depth: number; tree: Tree }) {
  const agents = agentsOf(row);
  const open = !tree.folded.has(row.key);
  const selected = row.key === tree.marked || (!open && tree.marked !== null && holds(agents, tree.marked));
  return (
    <SessionRows row={row}>
      <TaskItem
        row={row}
        session={session}
        depth={depth}
        selected={selected}
        tabs={agents.length > 0 ? { open, toggle: () => toggleSession(row.key) } : null}
        context={tree.context}
        renaming={tree.renaming === row.key}
        onRenamed={(title) => {
          tree.setRenaming(null);
          if (title) renameThread(row.key, title);
        }}
        onRename={row.kind === "local" ? () => tree.setRenaming(row.key) : undefined}
      />
      {open && agents.map((agent) => <RowTree key={agent.key} row={agent} session={session} depth={depth + 1} tree={tree} />)}
    </SessionRows>
  );
});

/**
 * A chat's row and the rows under it (while they're shown): where a drag can end (sessionDrag.tsx), one place, lit whole as
 * it's over any of them but one nested in it, which is its own (the user's call, Dec 23: "visually show it as being draggable
 * into another nest group"). Another chat of yours in its project dropped there goes under this one.
 */
function SessionRows({ row, children }: { row: TaskRowData; children: ReactNode }) {
  const own = row.kind === "local" && !row.chat.unassigned ? row.chat : null;
  const [id, projectId] = [own?.id, own?.projectId ?? null];
  const target = useMemo(() => (id ? rowTarget(id, projectId) : null), [id, projectId]);
  const drop = useDropTarget(`row:${row.key}`, target);
  return (
    <div className="session-rows" {...drop}>
      {children}
    </div>
  );
}

/** View on board (an agent's, its session's row), then everything its board row's menu has (Group, Open in, its worktree's name…). */
function menuIn(row: TaskRowData, session: string, context: MenuContext): MenuEntry[] {
  if (row.kind === "remote") return menuOf(row, context, "sidebar");
  return [viewOnBoard(row, context.actions, session), "separator", ...menuOf(row, context, "sidebar")];
}

type ItemProps = { row: TaskRowData; session: string; depth: number; selected: boolean; tabs: { open: boolean; toggle: () => void } | null; context: MenuContext; renaming: boolean; onRenamed: (title: string | null) => void; onRename: (() => void) | undefined };

/**
 * A chat's row, a session's own or an agent's alike, a level in for each level down (`depth`): its group's tag, right before its
 * title (the user's calls, Dec 23: "on the left of its title"; Dec 24: "all agent should get a tag to their immediate left of
 * the text just like at root level"), its title (with agents under it, its arrow right after it, as a project's: `tabs`, they're
 * shown under it or folded), changes and history, then its status in the fixed slot for ⋯, while that's hidden (Dec 23: the
 * dot "at the row's rightmost side"); the same ⋯ menu on every row (Dec 24: "same ... menu for agents"). Double-click one of
 * yours to rename it in place.
 */
function TaskItem({ row, session, depth, selected, tabs, context, renaming, onRenamed, onRename }: ItemProps) {
  // One of yours here, under way: dragged onto another chat's rows (or the tab bar shown), it moves under that one
  // (sessionDrag.tsx); what's dropped on its own is SessionRows'.
  const own = row.kind === "local" && !row.chat.unassigned ? row.chat : null;
  // Where its status goes, as its board row's (RowState).
  const mark = <RowState row={row} className="row-mark" />;
  // Its group's, over the room its row keeps for an icon, as its board row's (RowGroup).
  const relabel = row.kind === "local" && ownsSession(row.chat, context.accountId) ? { labels: context.labels, onChange: (id: string | null) => setLabel([row.chat.id], id) } : undefined;
  const lead = <RowGroup label={row.label} relabel={relabel} className="row-lead" />;
  const level = depth > 0 ? { className: "sub", style: { "--depth": depth } } : {};
  if (renaming && onRename) {
    return (
      <RenameRow end={<span className="row-end">{mark}</span>} {...level}>
        <span className="row-mark" />
        {lead}
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const menu = menuIn(row, session, context);
  const { lines, history } = rowDetails(row, context);
  // One that repeats stays a session of its own.
  const dragged: Dragged | null = own && !row.repeats ? draggedChat({ from: "row", id: own.id, label: row.title, icon: mark, parentId: own.parentId, projectId: own.projectId }, chatsUnder(row)) : null;
  return (
    <RightClickMenu entries={menu}>
      <Row
        {...level}
        icon={<span className="row-mark" />}
        lead={lead}
        label={row.title}
        selected={selected}
        onClick={() => openRow(row, context)}
        // What it opens read as it's reached: its chat and its changes (a teammate's, theirs), there at once.
        onPointerEnter={() => reachRow(row)}
        onFocus={() => reachRow(row)}
        {...(onRename && { onDoubleClick: onRename })}
        {...dragFrom(dragged)}
        {...(tabs && {
          after: (
            <button type="button" className="row-expand" aria-label="Tabs" aria-description={row.title} aria-expanded={tabs.open} onClick={tabs.toggle}>
              <ChevronRight size={10} />
            </button>
          ),
        })}
        end={
          <>
            {lines}
            {history}
            <span className="row-end">
              {mark}
              <span className="row-buttons">
                <MoreMenu entries={menu} />
              </span>
            </span>
          </>
        }
        data-title={row.title}
        data-group={row.group}
      />
    </RightClickMenu>
  );
}
