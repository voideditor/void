import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { boardGroupOf, taskStatus } from "../shared/kanban";
import { House } from "lucide-react";
import { isSideChat, ownsSession, type AppState, type Project, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardBots } from "./BoardBots";
import { manyMenuOf, menuOf, openRow, rowDetails } from "./rowMenus";
import { BoardSection, byCreator, sectionOf, sectionsOf, type Person, type SectionId, type SessionGroup } from "./BoardSections";
import { Find } from "./find/FindBar";
import { useOpenAdded } from "./boardStatus";
import { useSelection } from "./boardSelection";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { labelOf, labelsOf, setLabel } from "./labels";
import { NameInput } from "./NameInput";
import { askBox, newEntries } from "./NewChat";
import { usePopupBounds } from "./popups";
import { useRevealing } from "./moved";
import { renameProject, renameThread, STATUS_EVERY, statusQuery } from "./queries";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { reachLink } from "./settingsLinks";
import type { ShellActions } from "./shellActions";
import { chatsIn } from "./target";
import { historyOf, remoteHistory, TaskRow, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

export type Statuses = Record<string, WorktreeStatus>;

const isChats = (chats: ThreadInfo[]): chats is [ThreadInfo, ...ThreadInfo[]] => chats.length > 0;

/** A quit may have cut off a different agent from the one the task normally opens. */
function interruptedChat(chat: ThreadInfo, chats: ThreadInfo[], replying: ReadonlySet<string>) {
  if (chat.doneAt !== undefined || chat.canceledAt) return;
  return chats.find((t) => t.stopped?.by === "quit" && !replying.has(t.id));
}

/**
 * A project's tasks. In a repository, a task is a worktree the app made (not a task's branch): its chats and its branches'
 * agents'. Elsewhere, and for a chat without a folder, each chat, with the agents linked to it.
 */
function tasksOf(state: AppState, project: Project, statuses: Statuses, reviewing: ReadonlySet<string>) {
  const replying = new Set(state.replying);
  const open = state.threads.filter((t) => t.projectId === project.id && !t.archivedAt);
  const background = new Set<string>();
  for (const t of open) {
    if ((t.worktreePath && reviewing.has(t.worktreePath)) || state.work[t.id]?.some((w) => w.background && w.endedAt === null)) background.add(t.id);
  }
  const worktrees = project.path && project.git ? project.worktrees : null;
  // Those not in a worktree of the project's: each a task, its agents with it (linked to its own chat).
  const loose = open.filter((t) => !worktrees || t.worktreePath === null);
  const ownTask = (t: ThreadInfo) => !t.taskId || !loose.some((r) => r.id === t.taskId);
  const groups: { chats: [ThreadInfo, ...ThreadInfo[]]; worktreePath: string | null }[] = [
    ...loose.filter(ownTask).map((t) => ({ chats: [t, ...loose.filter((a) => a.taskId === t.id)] satisfies [ThreadInfo, ...ThreadInfo[]], worktreePath: t.worktreePath })),
    ...(worktrees ?? []).flatMap((w) => {
      const own = chatsIn(open, w.path);
      const branches = worktrees?.filter((b) => b.task === w.path).flatMap((b) => chatsIn(open, b.path)) ?? [];
      return w.task || !isChats(own) ? [] : [{ chats: [...own, ...branches] satisfies [ThreadInfo, ...ThreadInfo[]], worktreePath: w.path }];
    }),
  ];
  return groups.map(({ chats, worktreePath }) => {
    // Its main agent: its first chat with no role.
    const chat = chats.find((t) => !t.role) ?? chats[0];
    const activity = { replying, background, requests: state.requests, subagents: state.subagents, merge: worktreePath === null ? undefined : statuses[worktreePath]?.merge };
    const status = taskStatus(chats, activity);
    // Open a question first, then a teammate's request, then a chat interrupted by a quit.
    const request = state.teammateRequests.find((r) => chats.some((t) => t.id === r.chatId));
    const interrupted = interruptedChat(chat, chats, replying);
    const waiting = (request || interrupted) && status === "needs_you" ? chats.find((t) => taskStatus([t], activity) === "needs_you") : undefined;
    return {
      chat,
      worktreePath,
      attentionId: waiting?.id ?? request?.chatId,
      interruptedId: interrupted?.id,
      status: request ? "needs_you" as const : status,
      // When you last wrote to it (its own chats, not its agents'), what its row says and the board's ordered by.
      at: Math.max(...chats.filter((t) => !t.role || t === chat).map((t) => t.sentAt || t.startedAt || t.createdAt)),
      since: chat.startedAt ?? chat.createdAt,
      // Its agents finished since any of its chats was last shown: new to you (its row's blue dot).
      unread: Math.max(...chats.map((t) => t.finishedAt ?? 0)) > Math.max(...chats.map((t) => t.seenAt ?? 0)),
    };
  });
}

export function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], statuses: Statuses): Row[] {
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // When each recurring task's asked again: its row has it, as long as it repeats.
  const schedules = new Map(state.recurring.map((r) => [r.id, r]));
  // A project's board, its tasks; every project's, all of them.
  const reviewing = new Set(state.reviewRuns.filter((r) => r.review.state === "running").map((r) => r.task));
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses, reviewing));
  const local = tasks.map(({ chat, worktreePath, attentionId, interruptedId, status, at, since, unread }): Row => {
    const repeats = (chat.recurringId && schedules.get(chat.recurringId)) || null;
    // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's.
    const shared = projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
    const history = worktreePath ? historyOf(projects, statuses, worktreePath) : [];
    return { kind: "local", chat, worktreePath, attentionId, interruptedId, repeats, at, since, status, group: boardGroupOf(status, chat, repeats !== null), key: chat.id, title: chat.title, shared, label: labelOf(state, chat), place: placeOf(chat.projectId), unread, history };
  });
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: boardGroupOf(task.status), status: task.status, repeats: null, at: task.updatedAt, since: task.createdAt, shared: true, label: undefined, place: placeOf(task.projectId), unread: false, history: remoteHistory(task) }));
  // An archived task isn't on the board (Settings has it, to restore). Newest written to first; none dragged.
  return [...local, ...remote].sort((a, b) => b.at - a.at);
}

/** A task's facts at its title bar's right, as its row on the board has them: who made it. */
export function TaskFacts({ state, task }: { state: AppState; task: ThreadInfo }) {
  const person = state.cloud.me?.name ?? task.creator?.name ?? null;
  return (
    <span className="task-facts">
      {person && (
        <span className="pill static" aria-label="Made by">
          <Avatar name={person} />
          <span className="pill-label">{person}</span>
        </span>
      )}
    </span>
  );
}

/** Side chats aren't rows and their work never lights up the owner's row on the board or in the sidebar. */
export const boardState = (state: AppState): AppState => (state.threads.some(isSideChat) ? { ...state, threads: state.threads.filter((t) => !isSideChat(t)) } : state);

export type BoardActions = Pick<ShellActions, "openChat" | "openBesideChat" | "openRemote" | "openBot" | "removeBot" | "renameBot" | "openSettings" | "showProjectInSettings" | "openKanban" | "archiveWorktree" | "deleteWorktree" | "remove" | "deleteMany">;

export type LocalRow = Extract<Row, { kind: "local" }>;

export interface MenuContext {
  /** Its board's state (boardState): a task's chats, all of them, are marked unread. */
  state: AppState;
  projects: Project[];
  statuses: Statuses;
  actions: BoardActions;
  openIn: (target: string) => MenuEntry;
  rename: (key: string) => void;
}

/** The board background and ⋯ offer the same actions. A side board shares its project's next task preference. */
function useBoardMenu(project: Project | null, justMeFor: string | null, actions: BoardActions) {
  const key = justMeFor ?? project?.id;
  const incognito = useIncognito(key);
  const menu: MenuEntry[] = [
    project ? { label: "Project settings", read: reachLink, run: () => actions.showProjectInSettings(project.id) } : { label: "Settings", run: actions.openSettings },
  ];
  if (key && !project?.needsSetup) menu.push({ label: "Just me", checked: incognito, run: () => setIncognito(key, !incognito) });
  return { menu, incognito };
}

/**
 * The board's own right-click menu (docs/design.md, The board), on its tasks' scroll (`children`): New ›, what its box makes;
 * one picked, its box asked for it (askBox). Remote boards offer settings without the New submenu.
 */
function BoardMenu({ project, menu, children }: { menu: MenuEntry[]; project: Project | null; children: ReactNode }) {
  // New › on the board: its box making that, opened out, as every New opens it.
  const kinds = newEntries((kind) => askBox(kind));
  return (
    <RightClickMenu entries={project?.needsSetup ? menu : [{ label: "New", submenu: kinds }, "separator", ...menu]}>
      {children}
    </RightClickMenu>
  );
}

type Fold = SectionId | "bots";

/**
 * A board, as Linear's: its name and ⋯ (its settings, and Just me, which keeps the next task sent from it off
 * the team: `justMeFor`, whose it is); its Bots, its Repeats, then its Sessions, newest written to first, those shared from
 * elsewhere too (to read); then the box that makes another. Each row's box picks it (⌘ and ⇧ clicks too); right-clicking
 * one of those picked acts on them all (manyMenuOf). Right-clicked anywhere but a row or the box, its own menu
 * (BoardMenu). Its ⋯ at its title bar's right; its filter under the bar, over its tasks. Never beside a task's chat: the
 * board is its page (docs/design.md, The board).
 */
export function Kanban({ state, scope, justMeFor, suggestions, composer, actions }: { state: AppState; scope: Scope; justMeFor: string | null; suggestions: ReactNode; composer: ReactNode; actions: BoardActions }) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : [project].filter((p) => p !== null)), [scope.kind, project, state.projects]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<Fold>>(() => new Set());
  const scopeKey = project?.id ?? scope.kind;
  const { person, onFilter } = useCreatorFilter(`${state.cloud.currentTeam}:${scopeKey}`);
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  // Every worktree's read afresh, each row's: not only those a task's page shows (statusFocus).
  const statuses = useQueries({ queries: projects.map((p) => ({ ...statusQuery(p.id), queryFn: () => api.getStatus(p.id), refetchInterval: project ? STATUS_EVERY : false, refetchOnWindowFocus: true })), combine: statusesOf });
  const context = { state, projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const { menu, incognito } = useBoardMenu(project, justMeFor, actions);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, statuses), [state, scope.kind, projects, statuses]);
  const selection = useSelection();
  const unfold = (id: Fold) => setFolded((was) => new Set([...was].filter((g) => g !== id)));
  const creators = useMemo(() => byCreator(state, rows), [state, rows]);
  useRevealed(creators, { folded, person, unfold, unfilter: () => onFilter(null) });
  const people = creators.flatMap((c) => c.person ? [c.person] : []);
  const groups = sectionsOf(creators, person);
  // The rows as shown, top to bottom: what ⇧ picks along.
  const shown = groups.flatMap((g) => (folded.has(g.id) ? [] : g.lists.flatMap((l) => l.rows)));
  const keys = shown.map((r) => r.key);
  const picked = shown.filter((r) => selection.selected.has(r.key));
  const fold = (id: Fold) => () => setFolded((was) => new Set(was.has(id) ? [...was].filter((g) => g !== id) : [...was, id]));
  const placeOf = (projectId: string) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // Its projects' review bots, first, while there are any, as a group of tasks is (one's made in the box: Review bot).
  const reviewers = state.repoReviewers.filter((r) => projects.some((p) => p.id === r.projectId));
  const sectioned = useMemo(() => rows.map((r) => ({ key: r.key, kind: r.kind, group: sectionOf(r) })), [rows]);
  useOpenAdded(scopeKey, sectioned, reviewers, { folded, unfold: (added) => setFolded((was) => new Set([...was].filter((g) => !added.has(g)))) });
  const bots = reviewers.length > 0 && (
    <BoardBots key="bots" bots={reviewers} placeOf={placeOf} folded={folded.has("bots")} onFold={fold("bots")} renaming={renaming} setRenaming={setRenaming} actions={actions} />
  );
  const many = picked.length > 1 ? manyMenuOf(picked, context) : null;
  // A row's label changed: one of several picked, all of them (yours); else its own.
  const relabelled = (id: string) => (many && selection.selected.has(id) ? picked.flatMap((r) => (r.kind === "local" && ownsSession(r.chat, state.accountId) ? [r.chat.id] : [])) : [id]);
  const list = ({ rows: inGroup, person: creator, own }: SessionGroup) => (
    <div key={creator?.id ?? "local"} className="kanban-rows">
      {inGroup.map((row) => (
        <TaskRow
          key={row.key}
          row={row}
          person={own ? null : creator?.name ?? null}
          // One of several picked: what's done to them all; else its own.
          menu={many && selection.selected.has(row.key) ? many : menuOf(row, context, scope.kind)}
          renaming={row.kind === "local" && renaming === row.key}
          selected={selection.selected.has(row.key)}
          onCheck={(e) => (e.shiftKey ? selection.pick(keys, row.key, e) : selection.toggle(row.key))}
          onRenamed={(title) => {
            setRenaming(null);
            renameThread(row.key, title);
          }}
          onOpen={(e) => {
            if (e && selection.pick(keys, row.key, e)) return;
            openRow(row, context);
          }}
          {...rowDetails(row, context)}
          relabel={row.kind === "local" && ownsSession(row.chat, state.accountId) ? { labels: labelsOf(state), onChange: (id) => setLabel(relabelled(row.chat.id), id) } : undefined}
        />
      ))}
    </div>
  );
  const groupView = ({ id, label, count, lists }: (typeof groups)[number]) => (
    <BoardSection key={id} group={id} name={label} count={count} folded={folded.has(id)} onFold={fold(id)}>
      {lists.map(list)}
    </BoardSection>
  );
  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      <BoardHead project={project} menu={menu} person={person} people={people} onFilter={onFilter} />
      <Find id={`board:${scopeKey}`} region="main" />
      <BoardMenu menu={menu} project={project}>
        <div className="kanban-scroll" data-picking={selection.selected.size > 0 ? "" : undefined} onClick={(e) => e.target === e.currentTarget && selection.letGo()}>
          <div className="kanban-tasks">
            {bots}
            {groups.filter((g) => g.id === "recurring").map(groupView)}
            {/* Where the sessions start, under Bots and Repeats: what says there are none. */}
            {groups.length === 0 && rows.length > 0 && <p className="empty kanban-empty">No sessions match</p>}
            {groups.filter((g) => g.id !== "recurring").map(groupView)}
            {suggestions}
          </div>
        </div>
      </BoardMenu>
      {composer}
    </div>
  );
}

const statusesOf = (all: { data?: Statuses | undefined }[]): Statuses => Object.fromEntries(all.flatMap((q) => Object.entries(q.data ?? {})));

/** Keep each team and board's creator filter as it was left. No one picked means everyone. */
function useCreatorFilter(key: string) {
  const [filters, setFilters] = useState<Readonly<Record<string, Person | null>>>({});
  const onFilter = (next: Person | null) => setFilters((all) => ({ ...all, [key]: next }));
  return { person: filters[key] ?? null, onFilter };
}

/** View on board opens the task's group and reveals its row even when filtered out. */
function useRevealed(creators: SessionGroup[], board: { folded: ReadonlySet<Fold>; person: Person | null; unfold: (id: Fold) => void; unfilter: () => void }) {
  const revealing = useRevealing();
  if (!revealing) return;
  for (const { person, rows } of creators) {
    const shown = rows.find((r) => r.key === revealing);
    if (!shown) continue;
    if (board.folded.has(sectionOf(shown))) board.unfold(sectionOf(shown));
    if (board.person && person?.id !== board.person.id) board.unfilter();
    return;
  }
}

type BoardHeadProps = { project: Project | null; menu: MenuEntry[]; person: Person | null; people: Person[]; onFilter: (person: Person | null) => void };

/** The project actions stay in the title bar. The creator filter sits just below, above the scrolling tasks. */
function BoardHead({ project, menu, person, people, onFilter }: BoardHeadProps) {
  return (
    <>
      <BoardTitle project={project}>
        <div className="board-tools">
          <MoreMenu className="icon-button board-more" entries={menu} />
        </div>
      </BoardTitle>
      <div className="board-filter-bar">
        <Filters person={person} people={people} onChange={onFilter} />
      </div>
    </>
  );
}

/**
 * A board's title bar: its icon, a home (`House`, every board's: a project's, All projects', No project's), where a
 * page under it has Back's arrow, so its name stays put between them (.title-mark); its name (a project's renamed in place, double-clicked);
 * at its right, its tools (`children`).
 */
function BoardTitle({ project, children }: { project: Project | null; children: ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <header className="bar board-bar page-title">
      <House size={16} className="title-mark" aria-hidden />
      {renaming && project ? (
        <NameInput
          className="board-rename"
          label="Name"
          value={project.name}
          onDone={(next) => {
            setRenaming(false);
            if (next) renameProject(project.id, next);
          }}
        />
      ) : (
        <span className="bar-title board-title" onDoubleClick={() => project && setRenaming(true)}>
          {project ? project.name : "All projects"}
        </span>
      )}
      {children}
    </header>
  );
}

function Filters({ person, people, onChange }: { person: Person | null; people: Person[]; onChange: (person: Person | null) => void }) {
  const bounds = usePopupBounds();
  // While one's picked: their face first, the others faded under it. While none is: Everyone's E alone.
  const faces = person ? [person, ...people.filter((p) => p.id !== person.id)] : [];
  return (
    <div className="board-filters">
      <DropdownMenu.Root>
        <Tip label="Filter by creator">
          <DropdownMenu.Trigger asChild>
            <button type="button" className="facepile" aria-label="Filter by creator" data-filtered={person ? "" : undefined}>
              {faces.length === 0 && (
                <span className="facepile-face">
                  <EveryoneAvatar />
                </span>
              )}
              {faces.slice(0, 3).map(({ id, name }, i) => (
                // The first on top, the others tucked under it.
                <span key={id} className={clsx("facepile-face", id !== person?.id && "faded")} style={{ zIndex: 3 - i }}>
                  <Avatar name={name} />
                </span>
              ))}
              {faces.length > 3 && <span className="facepile-more">+{faces.length - 3}</span>}
            </button>
          </DropdownMenu.Trigger>
        </Tip>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="menu" align="end" sideOffset={4} {...bounds}>
            <div className="menu-scroll">
              {[null, ...people].map((who) => (
                <DropdownMenu.Item key={who?.id ?? ""} className="menu-item" data-checked={person?.id === who?.id || undefined} onSelect={() => onChange(who)}>
                  {who ? <Avatar name={who.name} /> : <EveryoneAvatar />}
                  <span className="label">{who?.name ?? "Everyone"}</span>
                </DropdownMenu.Item>
              ))}
            </div>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}
