import { replaceEqualDeep, useQuery } from "@tanstack/react-query";
import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";
import { GROUPS_ON, STATUS_FIRST } from "../shared/labels";
import { ownsSession, type AppState, type Project, type RepoReviewer, type ThreadInfo } from "../shared/types";
import { botMenu, BotPrMark } from "./BoardReviews";
import { BotName, BotState } from "./reviewIcons";
import { useOpenIn } from "./fileMenu";
import { useFoldedSessions } from "./foldedSessions";
import { rowsOf, type BoardActions, type MenuContext, type Statuses } from "./Kanban";
import { RowGroup } from "./GroupMenu";
import { labelsOf, setLabel } from "./labels";
import { NameInput } from "./NameInput";
import { ownsRow } from "./openProjects";
import { renameThread, statusQuery } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { menuOf, openRow, rowDetails, viewOnBoard, viewOnBoardAt } from "./rowMenus";
import { useShownInSidebar } from "./sidebarReveal";
import { seenBeside } from "./seen";
import { dragFrom } from "./sessionDrag";
import { dragOf, SessionDrop } from "./SessionDrop";
import { RenameRow, Row } from "./SidebarRow";
import { agentsOf, holds, reachRow, RowFold, RowState, useTeammatePrs, type Nested, type Row as TaskRowData } from "./TaskRow";
import { TriggerMark } from "./Triggers";
import { BotIcon, botColor } from "./ui/BotIcon";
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

/** What a project's rows share, drawn at any depth: what their menus act with, which are folded, which is marked, which renamed. */
type Tree = { context: MenuContext; folded: ReadonlySet<string>; marked: string | null; renaming: string | null; setRenaming: (key: string | null) => void };

/**
 * A project's PR bots, then its sessions (useSessions), under its row while it's opened out (the user's call, Dec 31: "all pr bots
 * listed above al sessions for now"): its bots all (the team's too) in its board's order, each opening its page; each session with
 * the agents under it, a level in for each level down, at any depth (the user's call, Dec 24: "should allow nesting infinitely
 * deep, not just shallow"), unless they're folded away (its arrow: foldedSessions.ts). PAGE sessions at a time, See more for the
 * next. The chat shown marked (`page`, in the session shown, `current`), as its tab on its session's bar is (the user's call, Dec
 * 31: "whatever tab you're selecting is the same as whatever agent row you're selecting in the left sidebar"; its bar's own chat's
 * from Dec 24): its own row, or, folded away, the nearest one over it that's drawn; one with no row, its session's; a bot's page
 * (`current`, its bot), its row. In view: the list goes as far as it, and is scrolled to it as it's shown.
 */
export function ProjectTasks({ board, project, rows, statuses, current, page, actions }: { board: AppState; project: Project; rows: TaskRowData[]; statuses: Statuses; current: string | null; page: string | null; actions: BoardActions }) {
  const [pages, setPages] = useState(1);
  // As far as the chat shown, and one just made on a project's page, its row the one sign of it (sidebarReveal.ts).
  const told = useShownInSidebar();
  const at = Math.max(rows.findIndex((row) => row.key === current), told === null ? -1 : rows.findIndex((row) => holds([row], told)));
  if (at >= pages * PAGE) setPages(Math.floor(at / PAGE) + 1);
  const [renaming, setRenaming] = useState<string | null>(null);
  const { accountId } = board;
  const labels = labelsOf(board);
  const openIn = useOpenIn();
  const context = useMemo((): MenuContext => ({ accountId, labels, projects: [project], statuses, actions, openIn, rename: setRenaming }), [accountId, labels, project, statuses, actions, openIn]);
  const list = useRef<HTMLDivElement>(null);
  const folded = useFoldedSessions("sidebar");
  const marked = page !== null && holds(rows, page) ? page : current;
  useLayoutEffect(() => {
    if (current) list.current?.querySelector(".row.selected")?.scrollIntoView({ block: "nearest" });
  }, [current, page]);
  const tree = useMemo((): Tree => ({ context, folded, marked, renaming, setRenaming }), [context, folded, marked, renaming]);
  const bots = botsIn(board, project.id);
  return (
    <div ref={list} className="project-tasks">
      {bots.map((bot) => <BotItem key={bot.id} bot={bot} color={botColor(bot.id, board.repoReviewers)} selected={bot.id === current} renaming={renaming === bot.id} setRenaming={setRenaming} actions={actions} />)}
      {rows.slice(0, pages * PAGE).map((row) => <RowTree key={row.key} row={row} depth={0} tree={tree} />)}
      {rows.length > pages * PAGE && <Row label="See more" className="see-more" onClick={(e) => { if (e) holdHover({ ...e, currentTarget: e.currentTarget.closest(".row") }); setPages(pages + 1); }} />}
    </div>
  );
}

/** A project's PR bots, as its board lists them: all of them, the team's too, in the order they were made. */
export const botsIn = (state: AppState, projectId: string) => state.repoReviewers.filter((bot) => bot.projectId === projectId);

/**
 * A PR bot's row, a session's row in size and place, its robot where a session's title starts, then its name 8 after it, as on its
 * board row; clicked, its page, as its board row opens it (BotPage, on Instructions), marked while that's shown; pointed at, its ⋯
 * with View on board first (its row there gone to), as a session's has, then its board row's menu (botMenu), as right-clicked;
 * renamed in place as a session's is, its field short of the ⋯'s room. Right after its name, which pull requests
 * it reviews, its mark, as on its board row (BotPrMark; the user's call, Jan 1: "the repeats/pr indicator thing isn't showing for
 * some reason in left sidebar, make it"). It doesn't drag.
 */
function BotItem({ bot, color, selected, renaming, setRenaming, actions }: { bot: RepoReviewer; color: string | undefined; selected: boolean; renaming: boolean; setRenaming: (key: string | null) => void; actions: BoardActions }) {
  const icon = (
    <span className="row-mark bot-mark">
      <BotIcon color={color} />
    </span>
  );
  if (renaming) {
    const done = (name: string | null) => {
      setRenaming(null);
      if (name && name !== bot.name) actions.renameReview(bot.id, name);
    };
    return (
      <RenameRow data-bot={bot.name} end={<span className="row-end"><BotState botId={bot.id} className="row-mark" /></span>}>
        {icon}
        <NameInput className="row-input" label="Name" value={bot.name} onDone={done} />
      </RenameRow>
    );
  }
  const menu: MenuEntry[] = [viewOnBoardAt(bot.id, bot.projectId, actions), "separator", ...botMenu(() => setRenaming(bot.id), () => actions.removeReview(bot))];
  return (
    <RightClickMenu entries={menu}>
      <Row
        icon={icon}
        label={<BotName bot={bot} />}
        selected={selected}
        onClick={() => actions.openReview(bot)}
        onDoubleClick={() => setRenaming(bot.id)}
        after={<BotPrMark bot={bot} />}
        end={
          <span className="row-end">
            <BotState botId={bot.id} className="row-mark" />
            <span className="row-buttons">
              <MoreMenu entries={menu} />
            </span>
          </span>
        }
        data-bot={bot.name}
      />
    </RightClickMenu>
  );
}

/**
 * A chat's row and the rows of the agents under it while they're shown (each its own RowTree, a level in), as the board's are
 * (TaskRow.tsx nested). Drawn again only as it changes, or what the project's rows share does (`tree`): a sidebar has a hundred
 * or more, each with two menus of its own, and the app's state changes many times a reply.
 */
const RowTree = memo(function RowTree({ row, depth, tree }: { row: TaskRowData; depth: number; tree: Tree }) {
  const agents = agentsOf(row);
  const open = agents.length > 0 ? !tree.folded.has(row.key) : null;
  const selected = row.key === tree.marked || (!open && tree.marked !== null && holds(agents, tree.marked));
  return (
    <SessionDrop row={row} from="row">
      <TaskItem
        row={row}
        depth={depth}
        open={open}
        selected={selected}
        context={tree.context}
        renaming={tree.renaming === row.key}
        onRenamed={(title) => {
          tree.setRenaming(null);
          if (title) renameThread(row.key, title);
        }}
        onRename={row.kind === "local" ? () => tree.setRenaming(row.key) : undefined}
      />
      {open && agents.map((agent) => <RowTree key={agent.key} row={agent} depth={depth + 1} tree={tree} />)}
    </SessionDrop>
  );
});

/** View on board, then everything its board row's menu has (Group, Open in, its worktree's name…). */
function menuIn(row: TaskRowData, context: MenuContext): MenuEntry[] {
  if (row.kind === "remote") return menuOf(row, context, "sidebar");
  return [viewOnBoard(row, context.actions), "separator", ...menuOf(row, context, "sidebar")];
}

type ItemProps = Nested & { selected: boolean; context: MenuContext; renaming: boolean; onRenamed: (title: string | null) => void; onRename: (() => void) | undefined };

/**
 * A chat's row, a session's own or an agent's alike, a level in for each level down (`depth`): its group's tag, right before its
 * title (the user's calls, Dec 23: "on the left of its title"; Dec 24: "all agent should get a tag to their immediate left of
 * the text just like at root level"; Dec 26: "tag goes to left of title in projectboard/sidebar"), its title, then, with a schedule,
 * its mark as on its board row (TriggerMark; the user's call, Jan 1: "the repeats/pr indicator thing isn't showing for some reason in
 * left sidebar, make it"), and, with agents under it, its arrow, as a project's (`open`: they're shown under it or folded), then at
 * its right its changes, its history and its status in
 * the fixed slot for ⋯, while that's hidden (Dec 23: the dot "at the row's rightmost side"; Dec 26: "status dots always go on the
 * right side"); the same ⋯ menu on every row (Dec 24: "same ... menu for agents"). Double-click one of yours to rename it in place.
 */
function TaskItem({ row, depth, open, selected, context, renaming, onRenamed, onRename }: ItemProps) {
  // Where its status goes, as its board row's (RowState).
  const mark = <RowState row={row} className="row-mark" />;
  // Its group's, over the room its row keeps for an icon, as its board row's (RowGroup).
  const mine = row.kind === "local" && ownsSession(row.chat, context.accountId);
  const relabel = mine ? { labels: context.labels, onChange: (id: string | null) => setLabel([row.chat.id], id) } : undefined;
  const lead = GROUPS_ON && <RowGroup label={row.label} relabel={relabel} className="row-lead" />;
  // Its icon's room: its status (STATUS_FIRST), or its tag's, over it; none with neither.
  const tagged = GROUPS_ON ? <span className="row-mark" /> : null;
  const icon = STATUS_FIRST ? mark : tagged;
  const level = depth > 0 ? { className: "sub", style: { "--depth": depth } } : {};
  if (renaming && onRename) {
    return (
      <RenameRow end={<span className="row-end">{!STATUS_FIRST && mark}</span>} {...level}>
        {icon}
        {lead}
        <NameInput className="row-input" label="Name" value={row.title} onDone={onRenamed} />
      </RenameRow>
    );
  }
  const menu = menuIn(row, context);
  const { lines, history } = rowDetails(row, context);
  return (
    <RightClickMenu entries={menu}>
      <Row
        {...level}
        data-key={row.key}
        icon={icon}
        lead={lead}
        label={row.title}
        selected={selected}
        onClick={() => openRow(row, context)}
        // What it opens read as it's reached: its chat and its changes (a teammate's, theirs), there at once.
        onPointerEnter={() => reachRow(row)}
        onFocus={() => reachRow(row)}
        {...(onRename && { onDoubleClick: onRename })}
        // Dragged onto another chat's rows (or the tab bar shown), it moves under that one; what's dropped on its own is SessionDrop's.
        {...dragFrom(dragOf(row, "row", mark))}
        after={
          <>
            {row.kind === "local" && <TriggerMark chat={row.chat} canChange={mine} />}
            {open !== null && <RowFold row={row} open={open} place="sidebar" />}
          </>
        }
        end={
          <>
            {lines}
            {history}
            <span className="row-end">
              {!STATUS_FIRST && mark}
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
