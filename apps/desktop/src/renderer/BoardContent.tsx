import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { sessionOf } from "../shared/bots";
import type { AppState, Bot, Project } from "../shared/types";
import { BotCard, PersonCard } from "./BoardCards";
import { BoardSection, botOf, byCreator, cardOf, drawnOf, personKey, SessionParts, useGoneTo, useOpenAdded, usePages, usePicked, type SectionId } from "./BoardSections";
import type { BoardActions, Scope } from "./Kanban";
import { askBox } from "./NewChat";
import { changeBot } from "./queries";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import type { Drawer } from "./SessionRows";
import { botMenuOf } from "./rowMenus";
import { BotIcon, SessionIcon } from "./stateIcons";
import type { Row } from "./TaskRow";
import { Tip } from "./Tip";

/** A project's bots can be made once it's set up here. */
export const takesBots = (project: Project): boolean => !project.needsSetup;

/** The projects a new bot can go in, each an entry that starts its onboarding there: a board's own, or, on every project's, a menu of them. */
type NewIn = { label: string; id: string; run: () => void };
const botPlaces = (projects: Project[], newBot: BoardActions["newBot"]): NewIn[] => projects.filter(takesBots).map((p) => ({ label: p.name, id: p.id, run: () => newBot(p.id) }));

/** New › on a board: a session (its box focused), or a bot, in the board's project; on every project's board, in the one picked. */
export function newEntries(projects: Project[], { newBot }: Pick<BoardActions, "newBot">): MenuEntry[] {
  const places = botPlaces(projects, newBot);
  const bot = { label: "Bot", icon: <BotIcon size={14} /> };
  const session = { label: "Session", icon: <SessionIcon size={14} />, run: () => askBox() };
  const [only] = places;
  if (!only) return [session];
  return [session, places.length === 1 ? { ...bot, run: only.run } : { ...bot, submenu: places }];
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
      <button type="button" className="icon-button small heading-add new-session" aria-label="New session" onClick={() => askBox()}>
        <Plus size={14} />
      </button>
    </Tip>
  );
}

/** What's on a board, over its sessions: its people, each with theirs, and its bots, each with its one, if it has started it. */
const contentOf = (state: AppState, projects: Project[], rows: Row[]) => ({
  people: byCreator(state, rows.filter((r) => !botOf(state, r))),
  bots: state.bots
    .filter((bot) => projects.some((p) => p.id === bot.projectId))
    .map((bot) => {
      const own = sessionOf(state.threads, bot.id)?.id;
      return { bot, session: rows.find((r) => r.key === own) };
    }),
});

/** Something on a board, by its section (useOpenAdded): a session, its `row`. */
type Item = { key: string; section: SectionId; synced: boolean; row?: Row };
const itemsOf = ({ people, bots }: ReturnType<typeof contentOf>, rows: Row[]): Item[] => [
  ...people.map((p) => ({ key: personKey(p), section: "people" as const, synced: !p.own })),
  ...bots.map(({ bot }) => ({ key: bot.id, section: "bots" as const, synced: false })),
  ...rows.map((row) => ({ key: row.key, section: "sessions" as const, synced: row.kind === "remote", row })),
];

/** In the list's place with only bots picked that have never run: that, and for one alone, the way to its settings. */
function NotRunYet({ bots, onSettings }: { bots: Bot[]; onSettings: (bot: Bot) => void }) {
  const [only, another] = bots;
  if (!only || another) return <p className="empty kanban-empty">None of these have run yet</p>;
  return (
    <p className="empty kanban-empty">
      Hasn’t run yet
      <button type="button" className="link" onClick={() => onSettings(only)}>
        Settings
      </button>
    </p>
  );
}

interface BoardContentProps {
  state: AppState;
  scope: Scope["kind"];
  scopeKey: string;
  projects: Project[];
  rows: Row[];
  actions: BoardActions;
  drawer: Drawer;
}

/**
 * What's on a board, top to bottom (the user's calls, Dec 24 and 25): a card for each person, then for each bot, then the
 * sessions, everyone's in one list, or those of the cards picked ("keep the original Sessions list at the bottom and use the
 * selection(s) of the person/bot as the thing that filters"). Each section folds; Bots is there with none in it, where one can be
 * made, so the first has a place to be made from.
 */
export function BoardContent({ state, scope, scopeKey, projects, rows, actions, drawer }: BoardContentProps) {
  const content = useMemo(() => contentOf(state, projects, rows), [state, projects, rows]);
  const { people, bots } = content;
  const [folded, setFolded] = useState<ReadonlySet<SectionId>>(() => new Set());
  const { picked, toggle, letGo } = usePicked(scopeKey, [...people.map(personKey), ...bots.map(({ bot }) => bot.id)]);
  const hidden = (row: Row) => picked.size > 0 && !picked.has(cardOf(state, row));
  const lists = byCreator(state, rows.filter((r) => !hidden(r)));
  const { pages, more, show } = usePages(scopeKey, lists);
  const fold = (id: SectionId) => setFolded(new Set(folded.has(id) ? [...folded].filter((f) => f !== id) : [...folded, id]));
  const section = (id: SectionId) => ({ id, folded: folded.has(id), onFold: () => fold(id) });
  useGoneTo(rows, (row) => {
    if (folded.has("sessions")) fold("sessions");
    if (hidden(row)) letGo();
    show(row.key);
  });
  // One of yours made while other cards are picked: they're let go, so it shows. A bot's first isn't yours to wait for.
  useOpenAdded(scopeKey, itemsOf(content, rows), ({ section: id, row }) => {
    if (folded.has(id)) fold(id);
    if (row && hidden(row) && !botOf(state, row)) letGo();
  });
  const places = botPlaces(projects, actions.newBot);
  const list = drawer(folded.has("sessions") ? [] : drawnOf(lists, pages));
  return (
    <>
      {people.length > 0 && (
        <BoardSection {...section("people")} name="People" count={people.length}>
          <div className="card-grid">
            {people.map((p) => (
              <PersonCard key={personKey(p)} person={p} picked={picked.has(personKey(p))} onPick={() => toggle(personKey(p))} />
            ))}
          </div>
        </BoardSection>
      )}
      {(bots.length > 0 || places.length > 0) && (
        <BoardSection {...section("bots")} name="Bots" count={bots.length} add={<NewBot places={places} />}>
          {bots.length > 0 && <BotCards state={state} bots={bots} actions={actions} picked={picked} onPick={toggle} />}
        </BoardSection>
      )}
      {(rows.length > 0 || picked.size > 0) && (
        <BoardSection {...section("sessions")} name="Sessions" count={lists.reduce((sum, l) => sum + l.rows.length, 0)} add={(scope === "all" || places.length > 0) && <NewSession />}>
          <SessionParts lists={lists} pages={pages} onMore={more} list={list} />
          {lists.length === 0 && <NotRunYet bots={bots.flatMap(({ bot }) => (picked.has(bot.id) ? [bot] : []))} onSettings={actions.openBotSettings} />}
        </BoardSection>
      )}
    </>
  );
}

/** The bots' cards, each with its menu, its name typed over in place. */
function BotCards({ state, bots, actions, picked, onPick }: Pick<BoardContentProps, "state" | "actions"> & { bots: ReturnType<typeof contentOf>["bots"]; picked: ReadonlySet<string>; onPick: (key: string) => void }) {
  const [renaming, setRenaming] = useState<string | null>(null);
  return (
    <div className="card-grid">
      {bots.map(({ bot, session }) => (
        <BotCard
          key={bot.id}
          bot={bot}
          session={session}
          menu={botMenuOf(bot, state, actions, setRenaming)}
          renaming={renaming === bot.id}
          onRenamed={(name) => {
            setRenaming(null);
            if (name) changeBot(bot.id, { name });
          }}
          picked={picked.has(bot.id)}
          onPick={() => onPick(bot.id)}
        />
      ))}
    </div>
  );
}
