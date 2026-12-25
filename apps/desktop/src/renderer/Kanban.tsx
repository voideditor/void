import { useQueries } from "@tanstack/react-query";
import clsx from "clsx";
import { DropdownMenu } from "radix-ui";
import { useMemo, useState, type ReactNode } from "react";
import { boardGroupOf, taskStatus } from "../shared/kanban";
import type { Label } from "../shared/labels";
import { agentsIndex, isSessionRoot, lookup, subtreeOf } from "../shared/sessions";
import { Plus } from "lucide-react";
import { isSideChat, ownsSession, type AppState, type Project, type PullRequestSummary, type ThreadInfo, type WorktreeStatus } from "../shared/types";
import { api } from "./api";
import { BoardBots, botPlaces, newBotEntry } from "./BoardBots";
import { useConfirm } from "./ConfirmDialog";
import { manyMenuOf, menuOf, openRow, rowDetails } from "./rowMenus";
import { BoardSection, byCreator, drawnOf, sectionOf, sectionsOf, SessionParts, usePages, useRevealed, type Person, type SectionId, type ShownList } from "./BoardSections";
import { Find } from "./find/FindBar";
import { useOpenAdded } from "./boardStatus";
import { useSelection } from "./boardSelection";
import { useFoldedSessions } from "./foldedSessions";
import { useOpenIn } from "./fileMenu";
import { setIncognito, useIncognito } from "./incognito";
import { labelOf, labelsOf, setLabel } from "./labels";
import { NameInput } from "./NameInput";
import { askBox, newEntries } from "./NewChat";
import { usePopupBounds } from "./popups";
import { useBoardScroll } from "./moved";
import { renameProject, renameThread, STATUS_EVERY, statusQuery } from "./queries";
import { chatState, goingOf, isNew, type Going } from "./sessionState";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { reachLink } from "./settingsLinks";
import type { ShellActions } from "./shellActions";
import { historyOf, nested, remoteHistory, TaskRow, useTeammatePrs, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Avatar, EveryoneAvatar } from "./ui/Avatar";

export type Scope = { kind: "project"; project: Project } | { kind: "all" };

export type Statuses = Record<string, WorktreeStatus>;

/**
 * A project's chats as rows (docs/design.md, Task row): each open one but a side chat (shared/sessions.ts), with the open agents
 * under it at any depth, wherever each works; its folder, where it works. A session's own chat's is its board's row; every
 * one's, its row in the sidebar (the user's call, Dec 24: agents "should basiclly be treated as swarm manager").
 */
function tasksOf(state: AppState, project: Project, statuses: Statuses, going: Going) {
  const { replying, reviewing } = going;
  const open = state.threads.filter((t) => t.projectId === project.id && !t.archivedAt && !isSideChat(t));
  const background = new Set<string>();
  for (const t of open) {
    if ((t.worktreePath && reviewing.has(t.worktreePath)) || state.work[t.id]?.some((w) => w.background && w.endedAt === null)) background.add(t.id);
  }
  // The agents under each, and the chat over it, the chats gone through once for all of them.
  const under = agentsIndex(open);
  const byId = lookup(open);
  const groups = open.map((own) => ({ chats: [own, ...subtreeOf(open, own.id, under)] satisfies [ThreadInfo, ...ThreadInfo[]], worktreePath: own.worktreePath, agents: under(own.id).map((t) => t.id) }));
  return groups.map(({ chats, worktreePath, agents }) => {
    // Its own chat: the one it's a row of.
    const [chat] = chats;
    const activity = { replying, background, requests: state.requests, subagents: state.subagents, merge: worktreePath === null ? undefined : statuses[worktreePath]?.merge };
    const request = state.teammateRequests.some((r) => chats.some((t) => t.id === r.chatId));
    return {
      chat,
      worktreePath,
      // Where the chat over it works (an agent's): working there too, its lines are that one's (taskTabs.ts linesOf).
      overPath: byId(chat.parentId ?? "")?.worktreePath ?? null,
      // Where its chats work, its own chat's first, each once: its history goes over them.
      folders: [...new Set(chats.flatMap((t) => (t.worktreePath === null ? [] : [t.worktreePath])))],
      status: request ? "needs_you" as const : taskStatus(chats, activity),
      // Its dot: its own chat's state alone (sessionState.ts), as each of its tabs has its own, on its tab and on its row
      // under this one in the sidebar (the user's call, Dec 22: "just give each one its own state").
      state: chatState(chat, going, chat.doneAt !== undefined || !!chat.canceledAt),
      // When you last wrote to it (its own chat, not its agents'), what its row says and the board's ordered by.
      at: chat.sentAt || chat.startedAt || chat.createdAt,
      since: chat.startedAt ?? chat.createdAt,
      // Its own chat new to you (its blue dot); each of its tabs is, or isn't, on its own.
      unread: isNew(chat),
      agents,
    };
  });
}

/** `statuses`, each worktree's; `prs`, GitHub's pull requests by their URL, a teammate's task's own among them (useTeammatePrs). */
export function rowsOf(state: AppState, scope: Scope["kind"], projects: Project[], { statuses, prs }: { statuses: Statuses; prs: ReadonlyMap<string, PullRequestSummary> }): Row[] {
  const placeOf = (projectId: string | null) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // When each recurring task's asked again: its row has it, as long as it repeats.
  const schedules = new Map(state.recurring.map((r) => [r.id, r]));
  // A project's board, its tasks; every project's, all of them.
  const going = goingOf(state);
  const tasks = projects.flatMap((p) => tasksOf(state, p, statuses, going));
  // Every chat's row, its agents' rows under it, then the sessions' own.
  const rows = new Map<string, LocalRow>();
  for (const { chat, worktreePath, overPath, folders, status, state: doing, at, since, unread } of tasks) {
    const repeats = (chat.recurringId && schedules.get(chat.recurringId)) || null;
    // Only a project on GitHub has its tasks sent to its team (cloud.ts); any other's, just its maker's.
    const shared = projects.some((p) => p.id === chat.projectId && p.repo !== null) ? chat.visibility === "shared" : null;
    const history = worktreePath ? historyOf(statuses, folders) : [];
    rows.set(chat.id, { kind: "local", chat, worktreePath, overPath, state: doing, agents: [], repeats, at, since, status, group: boardGroupOf(status, chat, repeats !== null), key: chat.id, title: chat.title, shared, label: labelOf(state, chat), place: placeOf(chat.projectId), unread, history });
  }
  for (const { chat, agents } of tasks) {
    const row = rows.get(chat.id);
    if (row) row.agents = agents.flatMap((id) => rows.get(id) ?? []);
  }
  const local = tasks.flatMap(({ chat }) => (isSessionRoot(chat) ? (rows.get(chat.id) ?? []) : []));
  // Who sees an agent is its session's to say (main/cloudSync.ts sends a session's chats with it): each row under one, its.
  const share = (row: Row, shared: boolean | null): void => {
    row.shared = shared;
    if (row.kind === "local") for (const agent of row.agents) share(agent, shared);
  };
  for (const row of local) share(row, row.shared);
  const remote = state.remoteTasks
    .filter((t) => projects.some((p) => p.id === t.projectId))
    .map((task): Row => ({ kind: "remote", task, key: task.id, title: task.title, group: boardGroupOf(task.status), status: task.status, repeats: null, at: task.updatedAt, since: task.createdAt, shared: true, label: undefined, place: placeOf(task.projectId), unread: false, history: remoteHistory(task, prs) }));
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

export type BoardActions = Pick<ShellActions, "openChat" | "openBesideChat" | "openRemote" | "openBot" | "newBot" | "removeBot" | "renameBot" | "openSettings" | "showProjectInSettings" | "openKanban" | "archiveSession" | "deleteSession" | "remove">;

export type LocalRow = Extract<Row, { kind: "local" }>;

/** All a row and its menus are drawn from besides the row itself: in the sidebar, it's drawn again only as one of these changes (RowTree). */
export interface MenuContext {
  /** The account signed in, whose sessions these change; and the groups they can go in. */
  accountId: string | undefined;
  labels: Label[];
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
 * The board's own right-click menu (docs/design.md, The board), on its tasks' scroll (`children`): New ›, what its box makes,
 * one picked, its box asked for it (askBox); and a Review bot (`bot`), as its Bots' + makes one. Remote boards offer settings
 * without the New submenu.
 */
function BoardMenu({ project, menu, bot, children }: { menu: MenuEntry[]; project: Project | null; bot: MenuEntry[]; children: ReactNode }) {
  const kinds = [...newEntries((kind) => askBox(kind)), ...bot];
  return (
    <RightClickMenu entries={project?.needsSetup ? menu : [{ label: "New", submenu: kinds }, "separator", ...menu]}>
      {children}
    </RightClickMenu>
  );
}

type Fold = SectionId | "bots";

/**
 * Sessions' + (docs/design.md, The board): the board's box making a Session, its description focused, as New › Session does
 * (askBox); shown, as Bots' is, only while its heading's row is pointed at (styles.css, .heading-add).
 */
function NewSession() {
  return (
    <Tip label="New session">
      <button type="button" className="icon-button small heading-add new-session" aria-label="New session" onClick={() => askBox("run")}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/**
 * A board, as Linear's: its name and ⋯ (its settings, and Just me, which keeps the next task sent from it off
 * the team: `justMeFor`, whose it is); its Bots, its Repeats, then its Sessions, newest written to first, those shared from
 * elsewhere too (to read); then the box that makes another. ⌘ and ⇧ clicks pick rows (no boxes: the user's call, Dec 21); right-clicking
 * one of those picked acts on them all (manyMenuOf). Right-clicked anywhere but a row or the box, its own menu
 * (BoardMenu). Its ⋯ at its title bar's right; its filter over its tasks, scrolled with them. Never beside a task's chat:
 * the board is its page (docs/design.md, The board).
 */
export function Kanban({ state, scope, justMeFor, suggestions, composer, actions }: { state: AppState; scope: Scope; justMeFor: string | null; suggestions: ReactNode; composer: ReactNode; actions: BoardActions }) {
  const project = scope.kind === "project" ? scope.project : null;
  const projects = useMemo(() => (scope.kind === "all" ? state.projects : [project].filter((p) => p !== null)), [scope.kind, project, state.projects]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [folded, setFolded] = useState<ReadonlySet<Fold>>(() => new Set());
  // A team that connects after an offline start brings a different board, not new additions to the local one.
  const scopeKey = `${state.cloud.currentTeam}:${project?.id ?? scope.kind}`;
  const { person, onFilter, scroll } = useBoardKept(scopeKey);
  // A project's own board keeps its worktrees' pull requests and merges fresh.
  const { statuses, prs } = useBoardStatuses(state, projects, project ? STATUS_EVERY : false);
  const context: MenuContext = { accountId: state.accountId, labels: labelsOf(state), projects, statuses, actions, openIn: useOpenIn(), rename: setRenaming };
  const { menu, incognito } = useBoardMenu(project, justMeFor, actions);
  const rows = useMemo(() => rowsOf(state, scope.kind, projects, { statuses, prs }), [state, scope.kind, projects, statuses, prs]);
  const selection = useSelection();
  const confirm = useConfirm();
  const creators = useMemo(() => byCreator(state, rows), [state, rows]);
  const groups = sectionsOf(creators, person);
  const { pages, more, show } = usePages(scopeKey, groups);
  useRevealed(creators, { folded, person, unfold: (id) => setFolded((was) => new Set([...was].filter((g) => g !== id))), unfilter: () => onFilter(null), show });
  // The rows as drawn, top to bottom (none past a See more, nor folded away under another): what ⇧ picks along.
  const under = useFoldedSessions();
  const shown = groups.flatMap((g) => (folded.has(g.id) ? [] : nested(drawnOf(g, pages), under).map(({ row }) => row)));
  const picked = shown.filter((r) => selection.selected.has(r.key));
  const fold = (id: Fold) => () => setFolded((was) => new Set(was.has(id) ? [...was].filter((g) => g !== id) : [...was, id]));
  const placeOf = (projectId: string) => (scope.kind === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  // Its projects' review bots, first, as a group of tasks is: with none yet too, its + making the first, where one can be.
  const reviewers = state.repoReviewers.filter((r) => projects.some((p) => p.id === r.projectId));
  const places = botPlaces(projects, actions.newBot);
  const sectioned = useMemo(() => rows.map((r) => ({ key: r.key, kind: r.kind, group: sectionOf(r) })), [rows]);
  useOpenAdded(scopeKey, sectioned, reviewers, { folded, unfold: (added) => setFolded((was) => new Set([...was].filter((g) => !added.has(g)))), show });
  const bots = (reviewers.length > 0 || places.length > 0) && <BoardBots key="bots" bots={reviewers} places={places} placeOf={placeOf} folded={folded.has("bots")} onFold={fold("bots")} renaming={renaming} setRenaming={setRenaming} actions={actions} />;
  const many = picked.length > 1 ? manyMenuOf(picked, context, confirm) : null;
  // A row's label changed: one of several picked, all of them (yours); else its own.
  const relabelled = (id: string) => (many && selection.selected.has(id) ? picked.flatMap((r) => (r.kind === "local" && ownsSession(r.chat, state.accountId) ? [r.chat.id] : [])) : [id]);
  // A person's list, its first `count` (its part's See more has the rest).
  const list = ({ rows: inGroup, shown: count, person: creator, own }: ShownList) => (
    <div key={creator?.id ?? "local"} className="kanban-rows">
      {nested(inGroup.slice(0, count), under).map(({ row, ...level }) => (
        <TaskRow
          key={row.key}
          row={row}
          {...level}
          person={own ? null : creator?.name ?? null}
          // One of several picked: what's done to them all; else its own.
          menu={many && selection.selected.has(row.key) ? many : menuOf(row, context, scope.kind)}
          renaming={row.kind === "local" && renaming === row.key}
          selected={selection.selected.has(row.key)}
          onRenamed={(title) => {
            setRenaming(null);
            renameThread(row.key, title);
          }}
          onOpen={(e) => {
            if (e && selection.pick(shown.map((r) => r.key), row.key, e)) return;
            openRow(row, context);
          }}
          {...rowDetails(row, context)}
          relabel={row.kind === "local" && ownsSession(row.chat, state.accountId) ? { labels: labelsOf(state), onChange: (id) => setLabel(relabelled(row.chat.id), id) } : undefined}
        />
      ))}
    </div>
  );
  const groupView = ({ id, label, count, lists }: (typeof groups)[number]) => (
    <BoardSection key={id} group={id} name={label} count={count} folded={folded.has(id)} onFold={fold(id)} add={id === "sessions" && !project?.needsSetup ? <NewSession /> : undefined}>
      <SessionParts group={id} lists={lists} pages={pages} onMore={(part) => more(id, part)} list={list} />
    </BoardSection>
  );
  return (
    <div className={clsx("kanban", incognito && "incognito")}>
      <BoardHead project={project} menu={menu} />
      <Find id={`board:${scopeKey}`} region="main" />
      <BoardMenu menu={menu} project={project} bot={newBotEntry(places)}>
        <div ref={scroll.ref} className="kanban-scroll" onScroll={scroll.onScroll} onClick={(e) => e.target === e.currentTarget && selection.letGo()}>
          <Filters person={person} people={creators.flatMap((c) => (c.person ? [c.person] : []))} onChange={onFilter} />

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

/**
 * `projects`' worktrees' statuses, every one's, each row's (not only those a task's page shows: statusFocus); and the pull
 * requests of their shared tasks, as GitHub lists them (useTeammatePrs). Both read again `every` ms, or not.
 */
function useBoardStatuses(state: AppState, projects: Project[], every: number | false) {
  const statuses = useQueries({ queries: projects.map((p) => ({ ...statusQuery(p.id), queryFn: () => api.getStatus(p.id), refetchInterval: every, refetchOnWindowFocus: true })), combine: statusesOf });
  return { statuses, prs: useTeammatePrs(state, projects, every) };
}

/** What's kept of each team's board as it was left: its creator filter, and where it's scrolled (Back puts it back there). */
const useBoardKept = (key: string) => ({ ...useCreatorFilter(key), scroll: useBoardScroll(key) });

/** Keep each team and board's creator filter as it was left. No one picked means everyone. */
function useCreatorFilter(key: string) {
  const [filters, setFilters] = useState<Readonly<Record<string, Person | null>>>({});
  const onFilter = (next: Person | null) => setFilters((all) => ({ ...all, [key]: next }));
  return { person: filters[key] ?? null, onFilter };
}

/** The project actions stay in the title bar. The creator filter (Filters) is the first thing in the tasks' scroll. */
function BoardHead({ project, menu }: { project: Project | null; menu: MenuEntry[] }) {
  return (
    <BoardTitle project={project}>
      <div className="board-tools">
        <MoreMenu className="icon-button board-more" entries={menu} />
      </div>
    </BoardTitle>
  );
}

/** A board's title bar: its name (a project's renamed in place, double-clicked); at its right, its tools (`children`). */
function BoardTitle({ project, children }: { project: Project | null; children: ReactNode }) {
  const [renaming, setRenaming] = useState(false);
  return (
    <header className="bar board-bar page-title">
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
        <span className="bar-title board-title" data-renames={project ? "" : undefined} onClick={() => project && setRenaming(true)}>
          {/* Its words in a box of their own, cut short at its end, so the name's box centers them as a crumb does (ui.css). */}
          <span className="label">{project ? project.name : "All projects"}</span>
        </span>
      )}
      {children}
    </header>
  );
}

/** Over the tasks, in their scroll: it scrolls with them, so none are cut off under it. */
function Filters({ person, people, onChange }: { person: Person | null; people: Person[]; onChange: (person: Person | null) => void }) {
  const bounds = usePopupBounds();
  // While one's picked: their face first, the others faded under it. While none is: Everyone's E alone.
  const faces = person ? [person, ...people.filter((p) => p.id !== person.id)] : [];
  return (
    <div className="board-filter-bar">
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
    </div>
  );
}
