import { Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { sessionOf } from "../shared/bots";
import type { AppState, Bot, Project } from "../shared/types";
import { BotRow } from "./BoardBots";
import { BoardReviews, newReviewEntry, reviewPlaces } from "./BoardReviews";
import type { BoardFilter, Choice, Facet, Facts } from "./BoardFilter";
import { BoardSection, botOf, byTeammate, sectionOf, SeeMore, teammateOf, useGoneTo, useOpenAdded, usePages, type SectionId } from "./BoardSections";
import { useFoldedSessions } from "./foldedSessions";
import type { BoardActions, Scope } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { askBox, newEntries as boxEntries } from "./NewChat";
import { changeBot } from "./queries";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import { botMenuOf, openBot, rowDetails, type BotContext } from "./rowMenus";
import type { Drawer } from "./SessionRows";
import { titleOf } from "../shared/labels";
import { BotIcon, markOf, stateName, type SessionState } from "./stateIcons";
import { agentsOf, doingOf, nested, type Row } from "./TaskRow";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { BlankTagIcon, GroupIcon } from "./ui/GroupIcon";

/** A project's bots can be made once it's set up here. */
export const takesBots = (project: Project): boolean => !project.needsSetup;

/** The projects a new bot can go in, each an entry that starts its onboarding there: a board's own, or, on every project's, a menu of them. */
type NewIn = { label: string; id: string; run: () => void };
const botPlaces = (projects: Project[], newBot: BoardActions["newBot"]): NewIn[] => projects.filter(takesBots).map((p) => ({ label: p.name, id: p.id, run: () => newBot(p.id) }));

/**
 * New › on a board: what its box makes, a session or Repeats (its box focused, making it), a PR review, or a bot, in the board's
 * project; on every project's board, in the one picked.
 */
export function newEntries(projects: Project[], { newBot, newReview }: Pick<BoardActions, "newBot" | "newReview">): MenuEntry[] {
  const places = botPlaces(projects, newBot);
  const bot = { label: "Bot", icon: <BotIcon size={14} /> };
  const made = [...boxEntries((kind) => askBox(kind)), ...newReviewEntry(reviewPlaces(projects, newReview))];
  const [only] = places;
  if (!only) return made;
  return [...made, places.length === 1 ? { ...bot, run: only.run } : { ...bot, submenu: places }];
}

/**
 * Bots' +, at its heading's right end, shown while the heading's pointed at (the user's calls, Dec 22; styles.css,
 * .heading-add): a new bot's onboarding (NewBotOnboard, drawn back into this as it's closed); on every project's board, a menu
 * of the projects it can go in first, where there are several.
 */
function NewBot({ places }: { places: NewIn[] }) {
  const [only] = places;
  if (!only) return null;
  const label = "New bot";
  if (places.length > 1) {
    return (
      <MoreMenu className="icon-button small heading-add new-bot" label={label} entries={places}>
        <Plus size={14} />
      </MoreMenu>
    );
  }
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small heading-add new-bot" aria-label={label} onClick={only.run}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/**
 * Sessions' + (docs/design.md, The board): the board's box, its description focused, as New › Session does (askBox); shown, as
 * Bots' is, only while its heading's row is pointed at (styles.css, .heading-add).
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

/** A bot, and its one session's row, once it has started it. */
type BotAt = { bot: Bot; session: Row | undefined };

/** What's on a board, by its sections (sectionOf): its bots, in the order they were made; your sessions, newest written to first; your teammates'. */
export const contentOf = (state: AppState, projects: Project[], rows: Row[]) => ({
  bots: state.bots
    .filter((bot) => projects.some((p) => p.id === bot.projectId))
    .map((bot): BotAt => {
      const own = sessionOf(state.threads, bot.id)?.id;
      return { bot, session: rows.find((r) => r.key === own) };
    }),
  // Its PR reviews, in the order they were made; its sessions that repeat, as yours are.
  reviews: state.repoReviewers.filter((r) => projects.some((p) => p.id === r.projectId)),
  recurring: rows.filter((r) => sectionOf(state, r) === "recurring"),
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

const NO_GROUP = "none";
/** Whose it is, by the filter: a teammate's id; yours, this. */
const YOURS = "";
/** A session's state, and those of the agents under it, at any depth. */
const statusesIn = (row: Row): SessionState[] => [statusOf(row), ...agentsOf(row).flatMap(statusesIn)];
/** What a session is, by what the filter tells them apart by: kept, whole, by its state or an agent's under it; by whose it is and its group, its own alone. */
const factsOf = (state: AppState, row: Row): Facts => ({ status: statusesIn(row), creator: [teammateOf(state, row)?.id ?? YOURS], group: [row.label?.id ?? NO_GROUP] });
/** A bot, by the filter: its session's state and group (none yet, idle and none), yours. */
const botFacts = (session: Row | undefined): Facts => ({ status: [statusOf(session)], creator: [YOURS], group: [session?.label?.id ?? NO_GROUP] });

/** The groups `rows` are in, and none, to tell them apart by, once some are in one. */
function groupsOf(state: AppState, rows: readonly (Row | undefined)[]): Facet[] {
  const used = new Set(rows.flatMap((r) => r?.label?.id ?? []));
  const groups = labelsOf(state).filter((l) => used.has(l.id)).map((l): Choice => ({ key: l.id, name: titleOf(l), icon: <GroupIcon look={l} /> }));
  return groups.length > 0 ? [{ id: "group", name: "Group", choices: [{ key: NO_GROUP, name: "No group", icon: <BlankTagIcon /> }, ...groups] }] : [];
}

/**
 * What the board's filter tells its sessions apart by, the same over all of them: their status; the groups yours and your bots'
 * are in (a session's own, not its agents'); and, with teammates' sessions there, whose each is, you first.
 */
export function boardFacets(state: AppState, { bots, recurring, sessions, team }: Content): Facet[] {
  const people = new Map(team.flatMap((r) => teammateOf(state, r) ?? []).map((p) => [p.id, { key: p.id, name: p.name, icon: <Avatar name={p.name} /> }]));
  const you: Choice = { key: YOURS, name: "You", icon: <Avatar name={state.cloud.me?.name ?? "You"} /> };
  return [STATUS, ...groupsOf(state, [...bots.map((b) => b.session), ...recurring, ...sessions]), ...(people.size > 0 ? [{ id: "creator" as const, name: "Created by", choices: [you, ...people.values()] }] : [])];
}

interface BoardContentProps {
  scope: Scope["kind"];
  scopeKey: string;
  rows: Row[];
  content: Content;
  filter: BoardFilter;
  context: BotContext;
  drawer: Drawer;
}

/**
 * What's on a board, top to bottom: its PR reviews (the user's call, Dec 26: "add back Bots ... rename them Bot -> PR Review"),
 * its bots (Andrew's call, Dec 25: "3 categores - Sessions, Team, and Bots ... but bots on top"), a row each; its sessions that
 * repeat (Repeats, the user's again from Dec 26); your sessions; your teammates', each with the agents under it, as the sidebar
 * nests them. Each section folds; the board's one filter (BoardFilterButton, in its title bar) keeps what the session sections
 * show, the bots' by their sessions, never the PR reviews; how many each has, and shows, are sessions. PR Review and Bots are
 * there with none in them, where one can be made, so the first has a place to be made from.
 */
export function BoardContent({ scope, scopeKey, rows, content, filter, context, drawer }: BoardContentProps) {
  const { state, projects, actions } = context;
  const pages = usePages(scopeKey);
  const [folded, setFolded] = useState<ReadonlySet<SectionId>>(() => new Set());
  const fold = (id: SectionId) => setFolded(new Set(folded.has(id) ? [...folded].filter((f) => f !== id) : [...folded, id]));
  const under = useFoldedSessions();
  const bots = content.bots.filter(({ session }) => filter.keeps(botFacts(session)));
  const kept = (id: "recurring" | "sessions" | "team") => content[id].filter((r) => filter.keeps(factsOf(state, r)));
  const [recurring, sessions, team] = [kept("recurring"), kept("sessions"), kept("team")];
  const [renaming, setRenaming] = useState<string | null>(null);
  /** A session's row, and those under it, in the way of nothing: its section open, its filter off if it hides it (unless it's only what Back comes from: it may have been opened out of it), and as far as it. */
  const show = (row: Row, asked: boolean) => {
    const id = sectionOf(state, row);
    if (folded.has(id)) fold(id);
    if (asked && !filter.keeps(factsOf(state, row))) filter.clear();
    if (id !== "bots" && id !== "reviews") pages.show(id, { recurring, sessions, team }[id].findIndex((r) => r.key === row.key));
  };
  useGoneTo(rows, show);
  useOpenAdded(scopeKey, itemsOf(state, content, rows), ({ section, row }) => (row ? show(row, true) : folded.has(section) && fold(section)));
  const shown = { recurring: folded.has("recurring") ? [] : pages.shown("recurring", recurring), sessions: folded.has("sessions") ? [] : pages.shown("sessions", sessions), team: folded.has("team") ? [] : pages.shown("team", team) };
  const drawn = { recurring: nested(shown.recurring, under), sessions: nested(shown.sessions, under), team: nested(shown.team, under) };
  const draw = drawer([...drawn.recurring, ...drawn.sessions, ...drawn.team]);
  const section = (id: SectionId, name: string, add?: ReactNode) => ({ id, name, folded: folded.has(id), onFold: () => fold(id), tools: add });
  const list = (id: "recurring" | "sessions" | "team", all: Row[]) => (
    <>
      {drawn[id].map(draw)}
      {all.length > shown[id].length && <SeeMore onClick={() => pages.more(id)} />}
      {all.length === 0 && <NoneMatch what="sessions" onClear={filter.clear} />}
    </>
  );
  const places = botPlaces(projects, actions.newBot);
  const nameOf = (projectId: string) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  const reviewsIn = reviewPlaces(projects, actions.newReview);
  return (
    <>
      {(content.reviews.length > 0 || reviewsIn.length > 0) && (
        <BoardReviews bots={content.reviews} places={reviewsIn} placeOf={nameOf} folded={folded.has("reviews")} onFold={() => fold("reviews")} renaming={renaming} setRenaming={setRenaming} actions={actions} />
      )}
      {(content.bots.length > 0 || places.length > 0) && (
        <BoardSection {...section("bots", "Bots", <NewBot places={places} />)} count={bots.length}>
          <BotRows bots={bots} nameOf={nameOf} context={context} />
          {content.bots.length > 0 && bots.length === 0 && <NoneMatch what="bots" onClear={filter.clear} />}
        </BoardSection>
      )}
      {content.recurring.length > 0 && (
        <BoardSection {...section("recurring", "Repeats")} count={recurring.length}>
          {list("recurring", recurring)}
        </BoardSection>
      )}
      {content.sessions.length > 0 && (
        <BoardSection {...section("sessions", "Sessions", (scope === "all" || places.length > 0) && <NewSession />)} count={sessions.length}>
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
 * What's on a board, each by its section, for what's added to it (useOpenAdded): a bot; a session, its `row`, a bot's on its bot's;
 * and one you've just made that's under another (⌘↩ in the box, in a worktree that one works in), by that one's. Not one an agent
 * starts: nothing's opened out for those.
 */
const itemsOf = (state: AppState, { reviews, bots }: Content, rows: Row[]): { key: string; section: SectionId; synced: boolean; row?: Row }[] => [
  ...reviews.map((bot) => ({ key: bot.id, section: "reviews" as const, synced: false })),
  ...bots.map(({ bot }) => ({ key: bot.id, section: "bots" as const, synced: false })),
  ...rows.flatMap((row) => {
    if (botOf(state, row)) return [];
    const made = agentsOf(row).filter((agent) => agent.kind === "local" && agent.chat.making);
    return [row, ...made].map(({ key }) => ({ key, section: sectionOf(state, row), synced: row.kind === "remote", row }));
  }),
];

/** In a list's place, its filter leaving none of it: that, and its filter off. */
function NoneMatch({ what, onClear }: { what: string; onClear: () => void }) {
  return (
    <p className="empty kanban-empty">
      No {what} match
      <button type="button" className="link" onClick={onClear}>
        Clear
      </button>
    </p>
  );
}

/** The bots' rows, each with its menu, its name typed over in place; clicked, its session (the chat of it that waits on you, if one does), or, till it has one, its settings, where what it'll start with is written. */
function BotRows({ bots, nameOf, context }: { bots: BotAt[]; nameOf: (projectId: string) => string | null; context: BotContext }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return bots.map(({ bot, session }) => (
    <BotRow
      key={bot.id}
      bot={bot}
      session={session}
      {...(session?.kind === "local" && { ...rowDetails(session, context, false), relabel: { labels: context.labels, onChange: (id) => setLabel([session.chat.id], id) } })}
      place={nameOf(bot.projectId)}
      menu={botMenuOf(bot, session, { ...context, rename: setRenaming })}
      renaming={renaming === bot.id}
      onRenamed={(name) => {
        setRenaming(null);
        if (name) changeBot(bot.id, { name });
      }}
      onOpen={() => (session?.kind === "local" ? openBot(session.chat, context) : context.actions.openBotSettings(bot))}
    />
  ));
}
