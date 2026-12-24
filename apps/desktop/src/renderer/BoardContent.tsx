import { Plus } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import type { AppState, Bot, Project } from "../shared/types";
import { BotRow, OPENS_TO, PersonRow } from "./BoardRows";
import { BoardSection, botOf, byPerson, personKey, useGoneTo, useOpenAdded, useOpened, type Place, type SectionId } from "./BoardSections";
import { canRun } from "./botActions";
import type { BoardActions, Scope } from "./Kanban";
import { askBox } from "./NewChat";
import { changeBot } from "./queries";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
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

/** What's on a board: its people and its bots, each with their sessions. */
const contentOf = (state: AppState, projects: Project[], rows: Row[]) => ({
  people: byPerson(state, rows),
  bots: state.bots
    .filter((bot) => projects.some((p) => p.id === bot.projectId))
    // All in the bot's project, which its row names on every project's board; and with the bot's own name, just over it: Session, as
    // its page's breadcrumbs have it (PageTitle.tsx).
    .map((bot) => ({ bot, rows: rows.flatMap((r) => (botOf(state, r) === bot ? [{ ...r, title: "Session", place: null }] : [])) })),
});

type Content = ReturnType<typeof contentOf>;

/** Everything on a board, by where it is (useOpenAdded): each person and bot, and each of their sessions. */
const itemsOf = ({ people, bots }: Content): (Place & { key: string; synced: boolean })[] => [
  ...people.flatMap((p) => [
    { key: personKey(p), section: "people" as const, synced: !p.own },
    ...p.rows.map((r) => ({ key: r.key, section: "people" as const, under: personKey(p), synced: !p.own || r.kind === "remote" })),
  ]),
  ...bots.flatMap(({ bot, rows }) => [{ key: bot.id, section: "bots" as const, synced: false }, ...rows.map((r) => ({ key: r.key, section: "bots" as const, under: bot.id, synced: false }))]),
];

/** Where what's gone to shows: a person or a bot, in their section; a session, under them, or only their row for one past those it opens out to. */
function placeOf({ people, bots }: Content, key: string): Place {
  const all = [...people.map((p) => ({ section: "people" as const, id: personKey(p), rows: p.rows })), ...bots.map(({ bot, rows }) => ({ section: "bots" as const, id: bot.id, rows }))];
  const whose = all.find(({ id, rows }) => id === key || rows.some((r) => r.key === key));
  if (!whose) return { section: "people" };
  return whose.rows.slice(0, OPENS_TO).some((r) => r.key === key) ? { section: whose.section, under: whose.id } : { section: whose.section };
}

interface BoardContentProps {
  state: AppState;
  scope: Scope["kind"];
  scopeKey: string;
  projects: Project[];
  rows: Row[];
  actions: BoardActions;
  /** What draws a session's row, told every one drawn, top to bottom (SessionRows.tsx). */
  drawer: (drawn: Row[]) => (row: Row) => ReactNode;
}

/**
 * What's on a board, top to bottom (the user's call, Dec 24: "the same kind of table that we had before but where we have 2
 * sections - people and bots"): a row for each person, then for each bot, each opening out to their sessions. Each section folds;
 * Bots is there with none in it, where one can be made, so the first has a place to be made from.
 */
export function BoardContent({ state, scope, scopeKey, projects, rows, actions, drawer }: BoardContentProps) {
  const content = useMemo(() => contentOf(state, projects, rows), [state, projects, rows]);
  const { people, bots } = content;
  const { folded, opened, fold, toggle, show } = useOpened();
  const [renaming, setRenaming] = useState<string | null>(null);
  const revealing = useGoneTo((key) => show(placeOf(content, key)));
  useOpenAdded(scopeKey, itemsOf(content), show);
  const places = botPlaces(projects, actions.newBot);
  const drawnOf = (section: SectionId, all: { id: string; rows: Row[] }[]) => (folded.has(section) ? [] : all.flatMap(({ id, rows: own }) => (opened.has(id) ? own.slice(0, OPENS_TO) : [])));
  const draw = drawer([...drawnOf("people", people.map((p) => ({ id: personKey(p), rows: p.rows }))), ...drawnOf("bots", bots.map(({ bot, rows: own }) => ({ id: bot.id, rows: own })))]);
  const shared = (id: string) => ({ opened: opened.has(id), onToggle: () => toggle(id), draw, revealing });
  const section = (id: SectionId) => ({ id, folded: folded.has(id), onFold: () => fold(id) });
  const botProps = (bot: Bot) => ({
    bot,
    place: scope === "all" ? (projects.find((p) => p.id === bot.projectId)?.name ?? null) : null,
    menu: [
      { label: "Run now", key: "n", disabled: !canRun(state, bot), run: () => void actions.runBot(bot) },
      "separator",
      { label: "Rename", key: "r", run: () => setRenaming(bot.id) },
      "separator",
      { label: "Delete…", key: "d", danger: true, run: () => actions.removeBot(bot) },
    ] satisfies MenuEntry[],
    renaming: renaming === bot.id,
    onRenamed: (name: string | null) => {
      setRenaming(null);
      if (name) changeBot(bot.id, { name });
    },
    onOpen: () => actions.openBot(bot),
  });
  return (
    <>
      {people.length > 0 && (
        <BoardSection {...section("people")} name="People" count={people.length}>
          {people.map((p) => (
            <PersonRow key={personKey(p)} {...shared(personKey(p))} person={p} onOpen={() => actions.openPerson(personKey(p), scope === "all" ? null : (projects[0]?.id ?? null))} />
          ))}
        </BoardSection>
      )}
      {(bots.length > 0 || places.length > 0) && (
        <BoardSection {...section("bots")} name="Bots" count={bots.length} add={<NewBot places={places} />}>
          {bots.map(({ bot, rows: own }) => (
            <BotRow key={bot.id} {...shared(bot.id)} {...botProps(bot)} rows={own} />
          ))}
        </BoardSection>
      )}
    </>
  );
}
