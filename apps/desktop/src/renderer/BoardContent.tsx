import { Plus } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { AppState, Project } from "../shared/types";
import { BoardReviews, newReviewEntry, reviewPlaces } from "./BoardReviews";
import type { Choice, Facet, Facts, Filtering } from "./Filter";
import { BoardSection, byTeammate, sectionOf, SeeMore, teammateOf, useBotGoneTo, useGoneTo, useOpenAdded, useFoldedSections, usePages, type SectionId } from "./BoardSections";
import { useFoldedSessions } from "./foldedSessions";
import type { BoardActions, Scope } from "./Kanban";
import { labelsOf } from "./labels";
import { askBox } from "./NewChat";
import type { MenuEntry } from "./RightClickMenu";
import type { RowsContext } from "./rowMenus";
import type { Drawer } from "./SessionRows";
import { titleOf } from "../shared/labels";
import { markOf, ScheduleIcon, SessionIcon, stateName, type SessionState } from "./stateIcons";
import { BOARD_SESSIONS, boardTarget, useDropTarget } from "./sessionDrag";
import { agentsOf, doingOf, nested, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { BlankTagIcon, GroupIcon } from "./ui/GroupIcon";

/**
 * New › on a board: a session (its box focused), or a PR bot, in the board's project; on every project's board, in the one picked
 * (a submenu then: no key). Their keys a project's menu's New session's and New PR bot's, N and P (its menu's S is Project settings).
 */
export const newEntries = (projects: Project[], { newReview }: Pick<BoardActions, "newReview">): MenuEntry[] => [
  { label: "Session", key: "n", icon: <SessionIcon size={14} />, run: () => askBox() },
  ...newReviewEntry(reviewPlaces(projects, newReview)),
];

/**
 * Sessions' + (docs/design.md, The board): the board's box, its description focused and the box lit, as New › Session does (askBox); shown, as
 * PR bots' is, only while its heading's row is pointed at (styles.css, .heading-add).
 */
function NewSession() {
  return (
    <Tip label="New session">
      <button type="button" className="icon-button small heading-add new-session" aria-label="New session" onClick={() => askBox()}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/** What's on a board, by its sections (sectionOf): its PR bots, in the order they were made; your sessions, newest written to first; your teammates'. */
export const contentOf = (state: AppState, projects: Project[], rows: Row[]) => ({
  reviews: state.repoReviewers.filter((r) => projects.some((p) => p.id === r.projectId)),
  sessions: rows.filter((r) => sectionOf(state, r) === "sessions"),
  team: byTeammate(state, rows.filter((r) => sectionOf(state, r) === "team")),
});
export type Content = ReturnType<typeof contentOf>;

const statusOf = (row: Row | undefined): SessionState => (row && doingOf(row)) ?? "idle";
/** The most pressing first; idle, none of the others, its icon's room blank as its dot's is. */
const STATUS: Facet = {
  id: "status",
  name: "Status",
  choices: (["asking", "interrupted", "new", "running", "idle"] as const).map((s) => ({ key: s, name: stateName(s), icon: s === "idle" ? null : markOf(s).icon })),
};

/** Whether a session, or an agent under it, has something that sends it messages (docs/design.md, Triggers): what bots and repeating sessions were found by. */
const TRIGGER: Facet = { id: "trigger", name: "Schedule", choices: [{ key: "some", name: "Has a schedule", icon: <ScheduleIcon size={14} /> }] };
const triggersIn = (row: Row): boolean => (row.kind === "local" && !!row.chat.triggers?.length) || agentsOf(row).some(triggersIn);

const NO_GROUP = "none";
/** Whose it is, by the filter: a teammate's id; yours, this. */
const YOURS = "";
/** A session's state, and those of the agents under it, at any depth. */
const statusesIn = (row: Row): SessionState[] => [statusOf(row), ...agentsOf(row).flatMap(statusesIn)];
/** What a session is, by what the filter tells them apart by: kept, whole, by its state or an agent's under it; by whose it is and its group, its own alone. */
const factsOf = (state: AppState, row: Row): Facts => ({ status: statusesIn(row), creator: [teammateOf(state, row)?.id ?? YOURS], group: [row.label?.id ?? NO_GROUP], trigger: triggersIn(row) ? ["some"] : [] });

/** The groups `rows` are in, and none, to tell them apart by, once some are in one. */
function groupsOf(state: AppState, rows: readonly (Row | undefined)[]): Facet[] {
  const used = new Set(rows.flatMap((r) => r?.label?.id ?? []));
  const groups = labelsOf(state).filter((l) => used.has(l.id)).map((l): Choice => ({ key: l.id, name: titleOf(l), icon: <GroupIcon look={l} /> }));
  return groups.length > 0 ? [{ id: "group", name: "Group", choices: [{ key: NO_GROUP, name: "No group", icon: <BlankTagIcon /> }, ...groups] }] : [];
}

/**
 * What the board's filter tells its sessions apart by, the same over all of them: their status; once one has any, whether it has a
 * schedule; the groups yours are in (a session's own, not its agents'); and, with teammates' sessions there, whose each is, you first
 * (the user's call, Dec 26: "Can filter by owner (human)").
 */
export function boardFacets(state: AppState, { sessions, team }: Content): Facet[] {
  const people = new Map(team.flatMap((r) => teammateOf(state, r) ?? []).map((p) => [p.id, { key: p.id, name: p.name, icon: <Avatar name={p.name} /> }]));
  const you: Choice = { key: YOURS, name: "You", icon: <Avatar name={state.cloud.me?.name ?? "You"} /> };
  const owner: Facet[] = people.size > 0 ? [{ id: "creator", name: "Owner", choices: [you, ...people.values()] }] : [];
  return [STATUS, ...(sessions.some(triggersIn) ? [TRIGGER] : []), ...groupsOf(state, sessions), ...owner];
}

interface BoardContentProps {
  scope: Scope["kind"];
  scopeKey: string;
  rows: Row[];
  content: Content;
  filter: Filtering;
  context: RowsContext;
  drawer: Drawer;
}

/**
 * What's on a board, top to bottom (the user's call, Dec 26: "so just pr bots, my sessions, team sessions"): its PR bots; your sessions;
 * your teammates', each with the agents under it, as the sidebar nests them. Each section folds; the board's one filter
 * (FilterButton, in its title bar) keeps what the session sections show, never the PR bots; how many each has, and shows, are
 * sessions. PR bots is there with none in it, where one can be made, so the first has a place to be made from.
 */
export function BoardContent({ scope, scopeKey, rows, content, filter, context, drawer }: BoardContentProps) {
  const { state, projects, actions } = context;
  const pages = usePages(scopeKey);
  const folded = useFoldedSections(scopeKey);
  const under = useFoldedSessions("board");
  const kept = (id: "sessions" | "team") => content[id].filter((r) => filter.keeps(factsOf(state, r)));
  const [sessions, team] = [kept("sessions"), kept("team")];
  const [renaming, setRenaming] = useState<string | null>(null);
  /** A session's row, and those under it, in the way of nothing: its section open and its filter off if they hide it (unless it's only what Back comes from: they're as they were left), and as far as it. */
  const show = (row: Row, asked: boolean) => {
    const id = sectionOf(state, row);
    if (asked) folded.open(id);
    if (asked && !filter.keeps(factsOf(state, row))) filter.clear();
    if (id !== "reviews") pages.show(id, { sessions, team }[id].findIndex((r) => r.key === row.key));
  };
  useGoneTo(rows, show);
  useBotGoneTo(content.reviews, () => folded.open("reviews"));
  useOpenAdded(scopeKey, itemsOf(state, content, rows), ({ section, row }) => (row ? show(row, true) : folded.open(section)));
  const shown = { sessions: folded.has("sessions") ? [] : pages.shown("sessions", sessions), team: folded.has("team") ? [] : pages.shown("team", team) };
  const drawn = { sessions: nested(shown.sessions, under), team: nested(shown.team, under) };
  const draw = drawer([...drawn.sessions, ...drawn.team]);
  const section = (id: SectionId, name: string, add?: ReactNode) => ({ id, name, folded: folded.has(id), onFold: () => folded.toggle(id), tools: add });
  const list = (id: "sessions" | "team", all: Row[]) => (
    <>
      {draw(drawn[id])}
      {all.length > shown[id].length && <SeeMore onClick={() => pages.more(id)} />}
      {all.length === 0 && <NoneMatch onClear={filter.clear} />}
    </>
  );
  // An agent dropped on Sessions, round the rows, or anywhere else on the board: a session of its own.
  const only = scope === "all" ? null : (projects[0]?.id ?? null);
  const out = useDropTarget(BOARD_SESSIONS, useMemo(() => boardTarget(only), [only]));
  const nameOf = (projectId: string) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  const reviewsIn = reviewPlaces(projects, actions.newReview);
  return (
    <>
      {(content.reviews.length > 0 || reviewsIn.length > 0) && (
        <BoardReviews bots={content.reviews} places={reviewsIn} placeOf={nameOf} folded={folded.has("reviews")} onFold={() => folded.toggle("reviews")} renaming={renaming} setRenaming={setRenaming} actions={actions} />
      )}
      {content.sessions.length > 0 && (
        <BoardSection {...section("sessions", "Sessions", (scope === "all" || projects.some((p) => !p.needsSetup)) && <NewSession />)} count={sessions.length} drop={out}>
          {list("sessions", sessions)}
        </BoardSection>
      )}
      {content.team.length > 0 && (
        <BoardSection {...section("team", "Team")} count={team.length}>
          {list("team", team)}
        </BoardSection>
      )}
    </>
  );
}

/**
 * What's on a board, each by its section, for what's added to it (useOpenAdded): a PR bot; a session, its `row`; and one you've just
 * made that's under another (⌘↩ in the box, in a worktree that one works in), by that one's. Not one an agent starts: nothing's
 * opened out for those.
 */
const itemsOf = (state: AppState, { reviews }: Content, rows: Row[]): { key: string; section: SectionId; synced: boolean; row?: Row }[] => [
  ...reviews.map((bot) => ({ key: bot.id, section: "reviews" as const, synced: bot.teamId !== undefined })),
  ...rows.flatMap((row) => {
    const made = agentsOf(row).filter((agent) => agent.kind === "local" && agent.chat.making);
    return [row, ...made].map(({ key }) => ({ key, section: sectionOf(state, row), synced: row.kind === "remote", row }));
  }),
];

/** In a list's place, its filter leaving none of it: that, and its filter off. */
function NoneMatch({ onClear }: { onClear: () => void }) {
  return (
    <p className="empty kanban-empty">
      No matches.
      <button type="button" className="link" onClick={onClear}>
        Clear filters
      </button>
    </p>
  );
}
