import { Plus } from "lucide-react";
import { useMemo } from "react";
import { sessionOf } from "../shared/bots";
import type { AppState, Project } from "../shared/types";
import { OPENS_TO, PersonRow } from "./BoardRows";
import { BoardSection, byPerson, personKey, useGoneTo, useOpenAdded, useOpened, type Place, type SectionId } from "./BoardSections";
import type { BoardActions, Scope } from "./Kanban";
import { askBox } from "./NewChat";
import { MoreMenu, type MenuEntry } from "./RightClickMenu";
import type { Drawer } from "./SessionRows";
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

/** What's on a board: its people, each with their sessions, and its bots, each with its one, if it has started it. */
const contentOf = (state: AppState, projects: Project[], rows: Row[]) => ({
  people: byPerson(state, rows),
  bots: state.bots
    .filter((bot) => projects.some((p) => p.id === bot.projectId))
    .map((bot) => {
      const own = sessionOf(state.threads, bot.id)?.id;
      return { bot, row: rows.find((r) => r.key === own) };
    }),
});

type Content = ReturnType<typeof contentOf>;

/** Everything on a board, by where it is (useOpenAdded): each person and each of their sessions, and each bot. */
const itemsOf = ({ people, bots }: Content): (Place & { key: string; synced: boolean })[] => [
  ...people.flatMap((p) => [
    { key: personKey(p), section: "people" as const, synced: !p.own },
    ...p.rows.map((r) => ({ key: r.key, section: "people" as const, under: personKey(p), synced: !p.own || r.kind === "remote" })),
  ]),
  ...bots.map(({ bot }) => ({ key: bot.id, section: "bots" as const, synced: false })),
];

/** Where what's gone to shows: a bot, or its session, on the bot's row; a person's session, under them, or on their row for one past those it opens out to. */
function placeOf({ people, bots }: Content, key: string): Place {
  if (bots.some(({ bot, row }) => bot.id === key || row?.key === key)) return { section: "bots" };
  const whose = people.find((p) => p.rows.slice(0, OPENS_TO).some((r) => r.key === key));
  return { section: "people", ...(whose && { under: personKey(whose) }) };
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
 * What's on a board, top to bottom (the user's call, Dec 24: "the same kind of table that we had before but where we have 2
 * sections - people and bots"): a row for each person, opening out to their sessions, then one for each bot, its session's. Each
 * section folds; Bots is there with none in it, where one can be made, so the first has a place to be made from.
 */
export function BoardContent({ state, scope, scopeKey, projects, rows, actions, drawer }: BoardContentProps) {
  const content = useMemo(() => contentOf(state, projects, rows), [state, projects, rows]);
  const { people, bots } = content;
  const { folded, opened, fold, toggle, show } = useOpened();
  const revealing = useGoneTo((key) => show(placeOf(content, key)));
  useOpenAdded(scopeKey, itemsOf(content), show);
  const places = botPlaces(projects, actions.newBot);
  const draw = drawer([
    ...(folded.has("people") ? [] : people.flatMap((p) => (opened.has(personKey(p)) ? p.rows.slice(0, OPENS_TO) : []))),
    ...(folded.has("bots") ? [] : bots.flatMap(({ row }) => row ?? [])),
  ]);
  const section = (id: SectionId) => ({ id, folded: folded.has(id), onFold: () => fold(id) });
  const nameOf = (projectId: string) => (scope === "all" ? (projects.find((p) => p.id === projectId)?.name ?? null) : null);
  return (
    <>
      {people.length > 0 && (
        <BoardSection {...section("people")} name="People" count={people.length}>
          {people.map((p) => {
            const id = personKey(p);
            return <PersonRow key={id} person={p} opened={opened.has(id)} onToggle={() => toggle(id)} onOpen={() => actions.openPerson(id, scope === "all" ? null : (projects[0]?.id ?? null))} draw={draw.session} revealing={revealing} />;
          })}
        </BoardSection>
      )}
      {(bots.length > 0 || places.length > 0) && (
        <BoardSection {...section("bots")} name="Bots" count={bots.length} add={<NewBot places={places} />}>
          {bots.map(({ bot, row }) => draw.bot(bot, row, nameOf(bot.projectId)))}
        </BoardSection>
      )}
    </>
  );
}
