import clsx from "clsx";
import { ArrowLeft, ChevronDown, Layers, Sparkles, Square, SquareTerminal } from "lucide-react";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Popover, RadioGroup } from "radix-ui";
import type { AppState, WorkItem } from "../shared/types";
import { api } from "./api";
import { Kept } from "./kept";
import { CopyButton } from "./Markdown";
import { revealRow } from "./moved";
import { usePopupBounds } from "./popups";
import { useAppState } from "./queries";
import { workIcon } from "./Running";
import { StateIcon, WorkView } from "./RunView";
import type { RunningPick } from "./sideTabs";
import { Stopwatch } from "./Stopwatch";
import { Tip } from "./Tip";
import { commandPreview } from "./ToolCall";
import { ago } from "./time";
import { NameIn } from "./ui/NameIn";
import { Caret } from "./ui/Caret";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { report } from "./ui/ErrorPopups";

type Pick = Exclude<RunningPick, null>;
type OpenFile = (file: string, line: number | null) => void;

/**
 * One of what's run beside the chat: its card's icons and words (its kind's icon named by its tooltip), whether it's at it,
 * since and till when, what opens it, and its Stop. `listed`: on the list (one a reply waited on is a call in the chat, its
 * page opened only from its line there).
 */
interface Entry {
  key: string;
  pick: Pick;
  /** Its type, which the Background tab's filter picks by: a background agent or a background command. */
  type: Exclude<Type, "all">;
  listed: boolean;
  going: boolean;
  since: number;
  ended: number | null;
  title: string;
  /** The full command for its popover. `title` shows only its program. */
  command?: string;
  state: ReactNode;
  /** Its kind's icon, named by its tooltip. */
  kind: ReactNode;
  kindName: string;
  stop?: () => void;
}

/** A background agent or command of `chat`'s: what it's for (a command: its program) and Stop while it runs. */
function workEntry(chat: string, w: WorkItem): Entry {
  const going = w.endedAt === null;
  const command = w.kind === "command";
  const Icon = workIcon(w);
  return {
    key: `work:${w.id}`,
    pick: { chat, id: w.id },
    type: command ? "command" : "agent",
    listed: w.background,
    going,
    since: w.startedAt,
    ended: w.endedAt,
    title: command ? commandPreview(w.title) : w.title.replace(/\s+/g, " "),
    ...(command && { command: w.title }),
    state: <StateIcon item={w} />,
    kind: <Icon size={14} />,
    kindName: command ? "Background command" : "Background agent",
    ...(going && w.background && { stop: () => void api.stopTask(chat, w.id).catch(report) }),
  };
}

/** What's run beside the column's chat (`owner`): its own and its side chats' background agents and commands. */
function entriesOf(state: AppState, owner: string | null): Entry[] {
  const chats = owner === null ? [] : [owner, ...state.threads.filter((t) => t.sideOf === owner).map((t) => t.id)];
  return chats.flatMap((chat) => (state.work[chat] ?? []).map((w) => workEntry(chat, w)));
}

/** Enter or Space on a card (not a button: Stop's in it), as a click. */
const pressed = (open: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  open();
};

/**
 * A row, as a board's is (36 tall, touching the next): nothing in its heading's caret's room, its state's icon where its
 * heading's name starts, then its kind's (named by its tooltip), then its words; how long it's been at it (or how long ago it
 * ended), and Stop while it goes.
 */
function Row({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  const { stop } = entry;
  return (
    <div className="list-item running-row" role="button" tabIndex={0} data-running={entry.key} onClick={onOpen} onKeyDown={pressed(onOpen)}>
      {entry.state}
      <Tip label={entry.kindName}>
        <span className="running-kind">{entry.kind}</span>
      </Tip>
      <NameIn id={entry.key} className={clsx("label", entry.type === "command" && "running-preview")} text={entry.title} />
      {entry.going ? <Stopwatch since={entry.since} className="list-time" /> : <span className="list-time">{ago(entry.ended ?? entry.since, true)}</span>}
      {stop && (
        <Tip label="Stop">
          <button
            type="button"
            className="icon-button small running-stop"
            aria-label="Stop"
            onClick={(e) => {
              e.stopPropagation();
              stop();
            }}
          >
            <Square size={12} />
          </button>
        </Tip>
      )}
    </div>
  );
}

/** A group of the list: its id (its fold's), its name, its rows, and whether it's open. */
type Group = { id: string; label: string; entries: Entry[]; open: boolean };
type PartProps = { group: Group; onFold: (open: boolean) => void; onPick: (pick: Pick) => void };

/**
 * A part of the list, as a board's group is (Kanban): its heading a row as tall as its rows, its caret where an icon would
 * be (no icon, the user's call, Dec 17), its name and how many (`.kanban-count`, no bubble), its caret over its rows' first
 * icons; clicked, it folds or opens, none in it too (pointed at and clicked as any: the user's call, Dec 17).
 */
function Part({ group: { label, entries, open }, onFold, onPick }: PartProps) {
  return (
    <section className="kanban-group running-part" data-part={label}>
      <button type="button" className="kanban-heading" aria-expanded={open} onClick={() => onFold(!open)}>
        <Caret open={open} />
        <span className="label">{label}</span>
        <span className="kanban-count">{entries.length}</span>
      </button>
      {open && entries.length > 0 && (
        <div className="kanban-rows running-rows">
          {entries.map((e) => (
            <Row key={e.key} entry={e} onOpen={() => onPick(e.pick)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Each group open or folded, by its id; one not given, open. */
type Folds = Partial<Record<string, boolean>>;

const going = (entries: Entry[]) => entries.filter((e) => e.going).sort((a, b) => b.since - a.since);
const ended = (entries: Entry[]) => entries.filter((e) => !e.going).sort((a, b) => (b.ended ?? b.since) - (a.ended ?? a.since));

/**
 * Its groups, by time (the user's call, Dec 20: all kinds together, each row's kind's icon saying which): Running (what still
 * goes, newest first), then Past (what's ended, the latest to end first), each shown with none in it too.
 */
function groupsOf(listed: Entry[], folds: Folds): Group[] {
  const times = [
    { id: "running", label: "Running", entries: going(listed) },
    { id: "past", label: "Past", entries: ended(listed) },
  ];
  return times.map((t) => ({ ...t, open: folds[t.id] ?? true }));
}

/** Which types the Background tab shows (its filter, atop its list): all of them, or one. */
type Type = "all" | "agent" | "command";
const TYPES: { id: Type; label: string; icon: ReactNode }[] = [
  { id: "all", label: "All", icon: <Layers size={14} aria-hidden /> },
  { id: "agent", label: "Background agents", icon: <Sparkles size={14} aria-hidden /> },
  { id: "command", label: "Commands", icon: <SquareTerminal size={14} aria-hidden /> },
];
const isType = (id: string): id is Type => TYPES.some((t) => t.id === id);

/**
 * The Background tab's filter, by type (a segmented control of icons alone, atop its groups, each named by its tooltip; the
 * user's call, Dec 20): All (the tab's own Layers), or Background agents (Sparkles, as their rows) or Commands alone.
 */
function TypeFilter({ type, onType }: { type: Type; onType: (type: Type) => void }) {
  return (
    <RadioGroup.Root className="segmented running-filter" orientation="horizontal" aria-label="Filter by type" value={type} onValueChange={(next) => isType(next) && onType(next)}>
      {TYPES.map((t) => (
        <Tip key={t.id} label={t.label}>
          <RadioGroup.Item className="tab" value={t.id} aria-label={t.label}>
            {t.icon}
          </RadioGroup.Item>
        </Tip>
      ))}
    </RadioGroup.Root>
  );
}

type ListProps = { entries: Entry[]; type: Type; onType: (type: Type) => void; folds: Folds; onFold: (folds: Folds) => void; onPick: (pick: Pick) => void };

/** The Background tab's list: its filter, then Running and Past, each folding, a row each, opening its page. */
function RunningList({ entries, type, onType, folds, onFold, onPick }: ListProps) {
  const listed = entries.filter((e) => e.listed && (type === "all" || e.type === type));
  return (
    <div className="messages running-page">
      <div className="messages-inner">
        <TypeFilter type={type} onType={onType} />
        {groupsOf(listed, folds).map((group) => (
          <Part key={group.id} group={group} onFold={(open) => onFold({ ...folds, [group.id]: open })} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

/** The program alone in the bar. Open it to read or copy the original command, line breaks and all. */
function CommandCrumb({ title, command }: { title: string; command: string }) {
  const bounds = usePopupBounds();
  return (
    <Popover.Root>
      <Popover.Trigger className="pill running-command" aria-label={`Show full command: ${title}`}>
        <span className="pill-label">{title}</span>
        <ChevronDown size={12} className="pill-chevron" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="menu running-command-menu" aria-label="Full command" align="start" sideOffset={6} {...bounds}>
          <pre className="code" tabIndex={0}>{command}</pre>
          <CopyButton text={command} what="the command" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * One's page, as a task's is from its board: ← Background (Back's arrow and its name: one button, which goes back to the
 * list, as a page's title bar has its first crumb; the user's call, Dec 22: "remoev the background icon ... and replace it
 * with a back button") › what it is, then what it did (A run).
 */
function RunningItem({ pick, entry, cwd, onBack, onOpenFile }: { pick: Pick; entry: Entry | undefined; cwd: string | null; onBack: () => void; onOpenFile: OpenFile }) {
  return (
    <div className="running-item">
      <div className="bar sub-bar">
        <button type="button" className="crumb" onClick={onBack}>
          <ArrowLeft size={16} className="crumb-arrow" aria-hidden />
          Background
        </button>
        <CrumbSeparator />
        {entry?.command !== undefined ? <CommandCrumb title={entry.title} command={entry.command} /> : <span className="bar-title">{entry?.title}</span>}
      </div>
      <WorkView key={pick.id} chat={pick.chat} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} />
    </div>
  );
}

/**
 * The column's Background tab (docs/design.md, Running): its chat's background agents and commands, together, what goes
 * (Running, with Stop), then what's ended (Past), a row each; one clicked (`pick`), its page in the tab's place, Background
 * to the list as it was left (Kept: folded, scrolled), the row come back from flashing there as a board's does (Rows gone to;
 * the user's call, Dec 22: "highlights the thing in a blue pang").
 */
export function RunningTab({ owner, pick, cwd, onPick, onOpenFile }: { owner: string | null; pick: RunningPick; cwd: string | null; onPick: (pick: RunningPick) => void; onOpenFile: OpenFile }) {
  const state = useAppState();
  const entries = useMemo(() => (state ? entriesOf(state, owner) : []), [state, owner]);
  const [folds, setFolds] = useState<Folds>({ past: false });
  const [type, setType] = useState<Type>("all");
  const page = pick && `work:${pick.id}`;
  const back = (key: string) => {
    onPick(null);
    revealRow(`[data-pane="side"] .running-row[data-running="${CSS.escape(key)}"]`);
  };
  return (
    <Kept
      ids={page ? ["list", page] : ["list"]}
      shown={page ?? "list"}
      view={(id) =>
        id === "list" ? <RunningList type={type} onType={setType} entries={entries} folds={folds} onFold={setFolds} onPick={onPick} /> : pick && <RunningItem pick={pick} entry={entries.find((e) => e.key === id)} cwd={cwd} onBack={() => back(id)} onOpenFile={onOpenFile} />
      }
    />
  );
}
