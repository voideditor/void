import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { byTabOrder } from "../shared/newChat";
import { isSideChat, ownsSession, type AppState, type Project, type ThreadInfo } from "../shared/types";
import { readAhead } from "./chatMessages";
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
import { dragFrom, rowTarget, useDropTarget, type Dragged } from "./sessionDrag";
import { chatState, goingOf, type Going } from "./sessionState";
import { RenameRow, Row } from "./SidebarRow";
import { IconIn, markOf } from "./stateIcons";
import { reachRow, RowState, useTeammatePrs, type Row as TaskRowData } from "./TaskRow";
import { holdHover } from "./ui/holdHover";

/** How many of a project's tasks show at a time; See more shows as many again. */
const PAGE = 10;
const NO_STATUSES: Statuses = {};
const NO_ROWS: TaskRowData[] = [];
const NO_TABS: readonly ThreadInfo[] = [];

/** My sessions, in board order (newest written to first). Filter after grouping, so a task's agents stay with their session. */
export function useSessions(board: AppState, project: Project, thread: ThreadInfo | null, open: boolean) {
  const statuses = useQuery({ ...statusQuery(project.id), enabled: open }).data ?? NO_STATUSES;
  // Pull requests as GitHub has them, for the user's tasks on another computer (the only shared ones listed here).
  const prs = useTeammatePrs(board, open ? [project] : [], false);
  // The task shown seen, its dot never blue for the frames till that's saved (as on its board).
  const seen = useMemo(() => (open ? seenBeside(board, thread) : null), [open, board, thread]);
  const rows = useMemo(() => (seen ? rowsOf(seen, "project", [project], { statuses, prs }).filter((row) => ownsRow(row, seen)) : NO_ROWS), [seen, project, statuses, prs]);
  return { rows, statuses, seen };
}

/**
 * Each session's tabs but its own (shell.ts sessionTabsOf's chats), for many sessions at once: the chats read once, by what
 * they're linked to (shared/sessions.ts), not again for each session.
 */
function tabsIndex(state: AppState): (root: ThreadInfo) => ThreadInfo[] {
  const byLink = new Map<string, ThreadInfo[]>();
  for (const t of state.threads) {
    if (t.archivedAt || !t.taskId || isSideChat(t)) continue;
    (byLink.get(t.taskId) ?? byLink.set(t.taskId, []).get(t.taskId))?.push(t);
  }
  return (root) => [...(byLink.get(root.id) ?? [])].sort(byTabOrder);
}

/** Each of these sessions' tabs but its own, in their bar's order (tabsIndex: the chats read once for them all), drawn under its row, a level in. */
function useTabsOf(seen: AppState, rows: readonly TaskRowData[]): ReadonlyMap<string, readonly ThreadInfo[]> {
  return useMemo(() => {
    const tabsOf = tabsIndex(seen);
    return new Map(rows.flatMap((row) => (row.kind === "local" ? [[row.key, tabsOf(row.chat)] as const] : [])));
  }, [seen, rows]);
}

/**
 * A project's sessions (useSessions), under its row while it's opened out, each with its tabs under it, a level in, unless
 * they're folded away (its arrow: foldedSessions.ts). PAGE sessions at a time, See more for the next. The chat shown (`shown`,
 * in the session shown, `current`) marked: its tab's row, or its session's, its tabs folded or its own tab shown; and in view:
 * the list goes as far as it, and is scrolled to it as it's shown.
 */
export function ProjectTasks({ board, project, rows, statuses, current, shown, actions }: { board: AppState; project: Project; rows: TaskRowData[]; statuses: Statuses; current: string | null; shown: string | null; actions: BoardActions }) {
  const [pages, setPages] = useState(1);
  const at = rows.findIndex((row) => row.key === current);
  if (at >= pages * PAGE) setPages(Math.floor(at / PAGE) + 1);
  const [renaming, setRenaming] = useState<string | null>(null);
  const context: MenuContext = { state: board, projects: [project], statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const list = useRef<HTMLDivElement>(null);
  const tabsOf = useTabsOf(board, rows);
  const folded = useFoldedSessions();
  const going = useMemo(() => goingOf(board), [board]);
  useLayoutEffect(() => {
    if (current) list.current?.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }, [current, shown]);
  return (
    <div ref={list} className="project-tasks">
      {rows.slice(0, pages * PAGE).map((row) => {
        const tabs = tabsOf.get(row.key) ?? NO_TABS;
        const open = !folded.has(row.key);
        const tabShown = open && tabs.some((t) => t.id === shown);
        return (
          <SessionRows key={row.key} row={row}>
            <TaskItem
              row={row}
              selected={row.key === current && !tabShown}
              tabs={tabs.length > 0 ? { open, toggle: () => toggleSession(row.key) } : null}
              context={context}
              renaming={renaming === row.key}
              onRenamed={(title) => {
                setRenaming(null);
                if (title) renameThread(row.key, title);
              }}
              onRename={row.kind === "local" ? () => setRenaming(row.key) : undefined}
            />
            {open && row.kind === "local" && tabs.map((tab) => <SubItem key={tab.id} chat={tab} session={row.chat} selected={tab.id === shown} going={going} context={context} />)}
          </SessionRows>
        );
      })}
      {rows.length > pages * PAGE && <Row label="See more" className="see-more" onClick={(e) => { if (e) holdHover({ ...e, currentTarget: e.currentTarget.closest(".row") }); setPages(pages + 1); }} />}
    </div>
  );
}

/**
 * A session's row and its tabs' rows under it (while they're shown): where a drag can end (sessionDrag.tsx), one place, lit
 * whole as it's over any of them, as a project is (the user's call, Dec 23: "visually show it as being draggable into
 * another nest group"). Another session of yours dropped there moves under this one, another's tab joins it.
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

/**
 * One of a session's tabs, under its row a level in (the user's call, Dec 22: "the tab sessions appear in the left side bar
 * under the thing that controls them"): its own state's dot, as its tab has it, and its name; clicked, it's shown (its
 * session's page, on its tab); dragged, it moves (sessionDrag.tsx: out to the sidebar, a session of its own; onto another
 * session, that one's tab).
 */
function SubItem({ chat, session, selected, going, context }: { chat: ThreadInfo; session: ThreadInfo; selected: boolean; going: Going; context: MenuContext }) {
  const own = ownsSession(session, context.state.accountId) && !session.unassigned;
  const state = chatState(chat, going, session.doneAt !== undefined || !!session.canceledAt);
  const mark = <IconIn className="row-mark" {...markOf(state)} />;
  const dragged: Dragged | null = own ? { kind: "tab", id: chat.id, session: session.id, projectId: chat.projectId, label: chat.title, icon: mark } : null;
  return (
    <Row
      icon={<span className="row-mark" />}
      label={chat.title}
      selected={selected}
      className="sub"
      // Its state at its end, as its session's row has it (the user's call, Dec 24: "status indicator dot everywhere should
      // ALWAYS be on rhs rightmost part").
      end={<span className="row-end">{mark}</span>}
      onClick={() => context.actions.openChat(chat.id)}
      onPointerEnter={() => readAhead(chat.id)}
      {...dragFrom(dragged)}
      data-title={chat.title}
    />
  );
}

/** View on board, then everything its board row's menu has (Label, Open in, its worktree's name…). */
function menuIn(row: TaskRowData, context: MenuContext): MenuEntry[] {
  if (row.kind === "remote") return menuOf(row, context, "sidebar");
  return [viewOnBoard(row, context.actions), "separator", ...menuOf(row, context, "sidebar")];
}

/**
 * Its group's tag, title (with its tabs, its arrow right after it, as a project's: `tabs`, they're shown under it or folded),
 * changes and history, then its status in the fixed slot for ⋯, while that's hidden (the user's call, Dec 23: the tag "on the
 * left of its title", the dot "at the row's rightmost side"). Double-click a local session to rename it in place.
 */
function TaskItem(props: { row: TaskRowData; selected: boolean; tabs: { open: boolean; toggle: () => void } | null; context: MenuContext; renaming: boolean; onRenamed: (title: string | null) => void; onRename: (() => void) | undefined }) {
  const { row, selected, tabs, context, renaming, onRenamed, onRename } = props;
  // One of yours here, under way: dragged onto another session's rows (or the tab bar shown), it moves under that session
  // (sessionDrag.tsx); what's dropped on its own is SessionRows'.
  const own = row.kind === "local" && !row.chat.unassigned ? row.chat : null;
  // Where its status goes, as its board row's (RowState).
  const mark = <RowState row={row} className="row-mark" />;
  // Its group's, over the room its row keeps for an icon, as its board row's (RowGroup).
  const relabel = row.kind === "local" && ownsSession(row.chat, context.state.accountId) ? { labels: labelsOf(context.state), onChange: (id: string | null) => setLabel([row.chat.id], id) } : undefined;
  const lead = <RowGroup label={row.label} relabel={relabel} className="row-lead" />;
  if (renaming && onRename) {
    return (
      <RenameRow end={<span className="row-end">{mark}</span>}>
        <span className="row-mark" />
        {lead}
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const menu = menuIn(row, context);
  const { lines, history } = rowDetails(row, context);
  // One that repeats stays a session of its own.
  const dragged: Dragged | null = own && !row.repeats ? { kind: "session", id: own.id, session: own.id, projectId: own.projectId, label: row.title, icon: mark } : null;
  const end = (
    <span className="row-end">
      {mark}
      <span className="row-buttons">
        <MoreMenu entries={menu} />
      </span>
    </span>
  );
  return (
    <RightClickMenu entries={menu}>
      <Row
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
            {end}
          </>
        }
        data-title={row.title}
        data-group={row.group}
      />
    </RightClickMenu>
  );
}
