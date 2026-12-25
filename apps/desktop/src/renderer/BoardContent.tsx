import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { sessionOf } from "../shared/bots";
import type { AppState, Bot, Project } from "../shared/types";
import { BotCard, PersonCard } from "./BoardCards";
import { BoardSection, byPerson, personKey, useGoneTo, useOpenAdded, type SectionId } from "./BoardSections";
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

/** What's on a board: its people, each with their sessions, and its bots, each with its one, if it has started it. */
const contentOf = (state: AppState, projects: Project[], rows: Row[]) => ({
  people: byPerson(state, rows),
  bots: state.bots
    .filter((bot) => projects.some((p) => p.id === bot.projectId))
    .map((bot) => {
      const own = sessionOf(state.threads, bot.id)?.id;
      return { bot, session: rows.find((r) => r.key === own) };
    }),
});

type Content = ReturnType<typeof contentOf>;

/** The section with `key`: the card of the bot, or the person, whose session it is. */
const sectionWith = ({ bots }: Content, key: string): SectionId => (bots.some(({ bot, session }) => bot.id === key || session?.key === key) ? "bots" : "people");

/** Everything on a board, by its section (useOpenAdded). */
const itemsOf = ({ people, bots }: Content): { key: string; section: SectionId; synced: boolean }[] => [
  ...people.map((p) => ({ key: personKey(p), section: "people" as const, synced: !p.own })),
  ...bots.map(({ bot }) => ({ key: bot.id, section: "bots" as const, synced: false })),
];

interface BoardContentProps {
  state: AppState;
  scope: Scope["kind"];
  scopeKey: string;
  projects: Project[];
  rows: Row[];
  actions: BoardActions;
}

/**
 * What's on a board, top to bottom (the user's spec, Dec 24): a card for each person, then for each bot. Each section folds;
 * Bots is there with none in it, where one can be made, so the first has a place to be made from.
 */
export function BoardContent({ state, scope, scopeKey, projects, rows, actions }: BoardContentProps) {
  const content = useMemo(() => contentOf(state, projects, rows), [state, projects, rows]);
  const { people, bots } = content;
  const [folded, setFolded] = useState<ReadonlySet<SectionId>>(() => new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const open = (id: SectionId) => setFolded((was) => new Set([...was].filter((g) => g !== id)));
  const toggle = (id: SectionId) => (folded.has(id) ? open(id) : setFolded(new Set([...folded, id])));
  const revealing = useGoneTo((key) => open(sectionWith(content, key)));
  useOpenAdded(scopeKey, itemsOf(content), open);
  const places = botPlaces(projects, actions.newBot);
  const section = (id: SectionId) => ({ id, folded: folded.has(id), onFold: () => toggle(id) });
  const botProps = (bot: Bot) => ({
    bot,
    place: scope === "all" ? (projects.find((p) => p.id === bot.projectId)?.name ?? null) : null,
    menu: [
      { label: "Run now", key: "n", disabled: !canRun(state, bot), run: () => void actions.runBot(bot) },
      { label: "Settings", key: "s", run: () => actions.openBotSettings(bot) },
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
          <div className="card-grid">
            {people.map((p) => (
              <PersonCard key={personKey(p)} person={p} revealing={revealing} onOpen={() => actions.openPerson(personKey(p), scope === "all" ? null : (projects[0]?.id ?? null))} />
            ))}
          </div>
        </BoardSection>
      )}
      {(bots.length > 0 || places.length > 0) && (
        <BoardSection {...section("bots")} name="Bots" count={bots.length} add={<NewBot places={places} />}>
          {bots.length > 0 && (
            <div className="card-grid">
              {bots.map(({ bot, session }) => (
                <BotCard key={bot.id} {...botProps(bot)} session={session} />
              ))}
            </div>
          )}
        </BoardSection>
      )}
    </>
  );
}
