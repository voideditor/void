import { GitPullRequest, Plus } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { AppState, Bot, Project } from "../shared/types";
import { BotCard, cardRows, PersonCard } from "./BoardCards";
import { ReviewerRow, reviewsOf } from "./BoardReviewers";
import { BoardSection, botOf, byPerson, latestOf, personKey, useGoneTo, useOpenAdded, type SectionId } from "./BoardSections";
import type { BoardActions, Scope } from "./Kanban";
import { askBox } from "./NewChat";
import { usePins } from "./pins";
import { changeBot } from "./queries";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import { whoseOf, type DrawRow } from "./SessionRows";
import { BotIcon, SessionIcon } from "./stateIcons";
import type { Row } from "./TaskRow";
import { Tip } from "./Tip";

/** A project's bots can be made once it's set up here; its PR reviewers, if it's on GitHub, where its pull requests are. */
export const takesBots = (project: Project): boolean => !project.needsSetup;
export const takesReviewers = (project: Project): boolean => !project.needsSetup && project.repo !== null;

/** The projects a new bot (or a PR reviewer) can go in, each an entry that makes one there: a board's own, or, on every project's, a menu of them. */
type Place = { label: string; id: string; run: () => void };
const placesIn = (projects: Project[], takes: (project: Project) => boolean, make: (projectId: string) => void): Place[] =>
  projects.filter(takes).map((p) => ({ label: p.name, id: p.id, run: () => make(p.id) }));

const placesFor = (projects: Project[], { newBot }: Pick<BoardActions, "newBot">) => ({
  bots: placesIn(projects, takesBots, (id) => newBot(id, false)),
  reviewers: placesIn(projects, takesReviewers, (id) => newBot(id, true)),
});

/** New ›'s entry for one: made in the board's project; on every project's board, in the one picked. */
function newEntry(label: string, icon: ReactNode, places: Place[]): MenuEntry[] {
  const [only] = places;
  if (!only) return [];
  return [places.length === 1 ? { label, icon, run: only.run } : { label, icon, submenu: places }];
}

/** New › on a board: a session (its box focused), a bot, or a PR reviewer. */
export function newEntries(projects: Project[], actions: Pick<BoardActions, "newBot">): MenuEntry[] {
  const { bots, reviewers } = placesFor(projects, actions);
  return [{ label: "Session", icon: <SessionIcon size={14} />, run: () => askBox() }, ...newEntry("Bot", <BotIcon size={14} />, bots), ...newEntry("PR reviewer", <GitPullRequest size={14} />, reviewers)];
}

/** A section's +, at its heading's right end, shown while the heading's pointed at (the user's call, Dec 22; styles.css, .heading-add). */
function AddButton({ label, places }: { label: string; places: Place[] }) {
  const [only] = places;
  if (!only) return null;
  if (places.length > 1) {
    return (
      <MoreMenu className="icon-button small heading-add" label={label} entries={places}>
        <Plus size={14} />
      </MoreMenu>
    );
  }
  return (
    <Tip label={label}>
      <button type="button" className="icon-button small heading-add" aria-label={label} onClick={only.run}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/** What's on a board: its PR reviewers, its people, its bots, and what's pinned, each with its sessions. */
function contentOf(state: AppState, projects: Project[], rows: Row[], pins: readonly string[]) {
  const here = state.bots.filter((b) => projects.some((p) => p.id === b.projectId));
  return {
    reviewers: here.filter((b) => b.reviewer),
    people: byPerson(state, rows),
    // All in the bot's project, which its card's head names on every project's board: its rows don't.
    bots: here.filter((b) => !b.reviewer).map((bot) => ({ bot, rows: rows.flatMap((r) => (botOf(state, r) === bot ? [{ ...r, place: null }] : [])) })),
    pinned: pins.flatMap((key) => rows.find((r) => r.key === key) ?? []),
  };
}

type Content = ReturnType<typeof contentOf>;

/** The section with the row, bot or PR reviewer `key`: its card's or its row's, before Pinned's. */
function sectionWith({ reviewers, bots }: Content, key: string): SectionId {
  if (reviewers.some((b) => b.id === key)) return "reviewers";
  return bots.some(({ bot, rows }) => bot.id === key || rows.some((r) => r.key === key)) ? "bots" : "people";
}

/** Everything on a board, by its section (useOpenAdded). */
const itemsOf = ({ reviewers, people, bots, pinned }: Content): { key: string; section: SectionId; synced: boolean }[] => [
  ...reviewers.map((b) => ({ key: b.id, section: "reviewers" as const, synced: false })),
  ...people.flatMap((p) => p.rows.map((r) => ({ key: r.key, section: "people" as const, synced: r.kind === "remote" }))),
  ...bots.flatMap(({ bot, rows }) => [bot.id, ...rows.map((r) => r.key)].map((key) => ({ key, section: "bots" as const, synced: false }))),
  ...pinned.map((r) => ({ key: `pinned ${r.key}`, section: "pinned" as const, synced: false })),
];

/** Every row a board draws, top to bottom: its cards' (each its latest), then what's pinned; none in a folded section. */
function drawnOn({ people, bots, pinned }: Content, folded: ReadonlySet<SectionId>, must: ReadonlySet<string>): Row[] {
  return [
    ...(folded.has("people") ? [] : people.flatMap((p) => latestOf(p.rows, cardRows(people.length), must))),
    ...(folded.has("bots") ? [] : bots.flatMap((b) => latestOf(b.rows, cardRows(bots.length), must))),
    ...(folded.has("pinned") ? [] : pinned),
  ];
}


interface BoardContentProps {
  state: AppState;
  scope: Scope["kind"];
  scopeKey: string;
  projects: Project[];
  rows: Row[];
  actions: BoardActions;
  /** Draws a session's row, told every one drawn (SessionRows.tsx). */
  drawer: (drawn: Row[]) => DrawRow;
}

/**
 * What's on a board, top to bottom (the user's spec, Dec 24): its PR reviewers, a row each; a card for each person, with their
 * latest sessions; a card for each bot, with its own; then the sessions pinned to it. Each section folds; PR Reviewers and Bots
 * are there with none in them, where one can be made, so the first has a place to be made from.
 */
export function BoardContent({ state, scope, scopeKey, projects, rows, actions, drawer }: BoardContentProps) {
  const pins = usePins();
  const content = useMemo(() => contentOf(state, projects, rows, pins), [state, projects, rows, pins]);
  const { reviewers, people, bots, pinned } = content;
  const [folded, setFolded] = useState<ReadonlySet<SectionId>>(() => new Set());
  const open = (id: SectionId) => setFolded((was) => new Set([...was].filter((g) => g !== id)));
  const toggle = (id: SectionId) => (folded.has(id) ? open(id) : setFolded(new Set([...folded, id])));
  const must = useGoneTo((key) => open(sectionWith(content, key)));
  useOpenAdded(scopeKey, itemsOf(content), open);
  const draw = drawer(drawnOn(content, folded, must));
  const places = placesFor(projects, actions);
  const botProps = useBotProps(scope === "all" ? projects : [], actions);
  const section = (id: SectionId) => ({ id, folded: folded.has(id), onFold: () => toggle(id) });
  return (
    <>
      {(reviewers.length > 0 || places.reviewers.length > 0) && (
        <BoardSection {...section("reviewers")} name="PR Reviewers" count={reviewers.length} add={<AddButton label="New PR reviewer" places={places.reviewers} />}>
          <div className="kanban-rows">
            {reviewers.map((bot) => (
              <ReviewerRow key={bot.id} {...botProps(bot)} latest={reviewsOf(state.prReviews, bot)[0]} />
            ))}
          </div>
        </BoardSection>
      )}
      {people.length > 0 && (
        <BoardSection {...section("people")} name="People" count={people.length}>
          <div className="card-grid">
            {people.map((p) => (
              <PersonCard key={personKey(p)} person={p} count={cardRows(people.length)} must={must} draw={draw} onOpen={() => actions.openPerson(personKey(p), scope === "all" ? null : (projects[0]?.id ?? null))} />
            ))}
          </div>
        </BoardSection>
      )}
      {(bots.length > 0 || places.bots.length > 0) && (
        <BoardSection {...section("bots")} name="Bots" count={bots.length} add={<AddButton label="New bot" places={places.bots} />}>
          {bots.length > 0 && (
            <div className="card-grid">
              {bots.map(({ bot, rows: own }) => (
                <BotCard key={bot.id} {...botProps(bot)} rows={own} count={cardRows(bots.length)} must={must} draw={draw} />
              ))}
            </div>
          )}
        </BoardSection>
      )}
      {pinned.length > 0 && (
        <BoardSection {...section("pinned")} name="Pinned" count={pinned.length}>
          <div className="kanban-rows">{pinned.map((row) => draw(row, "pinned", whoseOf(state, row)))}</div>
        </BoardSection>
      )}
    </>
  );
}

/** What a bot's card and a PR reviewer's row have alike: its project's name (among `named`), its menu, renaming it, and its page. */
function useBotProps(named: Project[], actions: BoardActions) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (bot: Bot) => {
    const run: MenuEntry[] = bot.reviewer ? [] : [{ label: "Run now", key: "n", disabled: !bot.instructions, run: () => actions.runBot(bot) }, "separator"];
    return {
      bot,
      place: named.find((p) => p.id === bot.projectId)?.name ?? null,
      menu: [...run, { label: "Rename", key: "r", run: () => setRenaming(bot.id) }, "separator", { label: "Delete…", key: "d", danger: true, run: () => actions.removeBot(bot) }] satisfies MenuEntry[],
      renaming: renaming === bot.id,
      onRenamed: (name: string | null) => {
        setRenaming(null);
        if (name) changeBot(bot.id, { name });
      },
      onOpen: () => actions.openBot(bot),
    };
  };
}
