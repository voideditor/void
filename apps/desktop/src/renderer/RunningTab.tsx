import clsx from "clsx";
import { ChevronRight, Layers, Square } from "lucide-react";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { AppState, RepoReviewer, ReviewRun, WorkItem } from "../shared/types";
import { api } from "./api";
import { reviewerIcon } from "./ChatTabs";
import { Kept } from "./kept";
import { readRun, ReviewRunView } from "./ReviewRunView";
import { useAppState } from "./queries";
import { workIcon } from "./Running";
import { StateIcon, standing, WorkView } from "./RunView";
import type { RunningPick } from "./sideTabs";
import { Stopwatch } from "./SpecView";
import { Tip } from "./Tip";
import { commandPreview } from "./ToolCall";
import { ago } from "./time";
import { BotIcon, botColor } from "./ui/BotIcon";
import { NameIn } from "./ui/NameIn";
import { Caret } from "./ui/Caret";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";

type Pick = Exclude<RunningPick, null>;
type OpenFile = (file: string, line: number | null) => void;

/**
 * One of what's run beside the chat: its card's icons and words (its kind's icon named by its tooltip), whether it's at it,
 * since and till when, what opens it, and its Stop. `listed`: on the list (a background agent or command, or a review; one a
 * reply waited on is a call in the chat, its page opened only from its line there).
 */
interface Entry {
  key: string;
  pick: Pick;
  listed: boolean;
  going: boolean;
  since: number;
  ended: number | null;
  title: string;
  preview?: string;
  detail?: string;
  state: ReactNode;
  /** Its kind's icon, named by its tooltip; none where the list says what it is (a bot's own Runs). */
  kind?: ReactNode;
  kindName?: string;
  /** A review's bot's robot, before its name atop its page; and the bot, whose page its name there opens. */
  bot?: ReactNode;
  botId?: string;
  /** The group it's listed under where a list groups by its own (a bot's Runs: its task's). */
  group?: { id: string; label: string };
  /** What its review found, after its verdict's word (a bot's Runs: a fail's what it found), as any detail is. */
  result?: { verdict: string; text: string };
  /** Which commit, at its right before when (a review's): a row's id, as a commit list has it, lined up row to row. */
  meta?: string;
  stop?: () => void;
  /** What its page shows, read as its card's reached (pointed at, or by the keyboard): clicked, its page shows whole. */
  read?: () => Promise<unknown>;
}

/** A background agent or command of `chat`'s: what it's for (a command: Running command, and a short preview of it), and Stop while it goes in the background. */
function workEntry(chat: string, w: WorkItem): Entry {
  const going = w.endedAt === null;
  const command = w.kind === "command";
  const Icon = workIcon(w);
  return {
    key: `work:${w.id}`,
    pick: { kind: "work", chat, id: w.id },
    listed: w.background,
    going,
    since: w.startedAt,
    ended: w.endedAt,
    title: command ? `${going ? "Running" : "Ran"} command` : w.title.replace(/\s+/g, " "),
    ...(command && { preview: commandPreview(w.title) }),
    ...(!going && { detail: standing(w) }),
    state: <StateIcon item={w} />,
    kind: <Icon size={14} />,
    kindName: command ? "Background command" : "Background agent",
    ...(going && w.background && { stop: () => void api.stopTask(chat, w.id).catch(report) }),
  };
}

/** A review of a commit of the task's (a PR reviewer's run): its verdict, its bot (Bot icon), and the commit. A bot's Runs say it too (BotPage). */
export function runEntry(run: ReviewRun, bots: readonly RepoReviewer[]): Entry {
  const going = run.review.state === "running";
  return {
    key: `run:${run.id}`,
    pick: { kind: "run", id: run.id },
    listed: true,
    going,
    since: run.at,
    ended: going ? null : run.at,
    // "Bot: " before its name, "Swarm: " before a swarm's (the user's call, Dec 17: "so i can even follow").
    title: `Bot: ${run.reviewer}`,
    // The commit by its short id alone (no subject: read as a task's, the user's call, Dec 17), at the row's right, before
    // when, lined up row to row (a status's icon and words lead a row; an id's at its end: the user's call, Dec 18).
    meta: `Commit: ${run.commit.sha.slice(0, 7)}`,
    state: reviewerIcon(run.review),
    kind: <BotIcon color={botColor(run.reviewerId, bots)} />,
    // Its robot's tooltip, "Bot" (the user's call, Dec 17: "it should say Bot not Reviewer").
    kindName: "Bot",
    bot: <BotIcon color={botColor(run.reviewerId, bots)} />,
    botId: run.reviewerId,
    read: () => readRun(run),
  };
}

/** What's run beside the column's chat (`owner`): its own and its side chats' background agents and commands, and its task's reviews. */
function entriesOf(state: AppState, owner: string | null, runs: readonly ReviewRun[]): Entry[] {
  const chats = owner === null ? [] : [owner, ...state.threads.filter((t) => t.sideOf === owner).map((t) => t.id)];
  return [...chats.flatMap((chat) => (state.work[chat] ?? []).map((w) => workEntry(chat, w))), ...runs.map((run) => runEntry(run, state.repoReviewers))];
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
 * ended), and Stop while it goes; the one open beside the list (a bot's Runs' Transcript) picked out.
 */
function Row({ entry, picked, onOpen }: { entry: Entry; picked: boolean; onOpen: () => void }) {
  const { stop, read } = entry;
  const reach = () => void read?.().catch(() => {});
  // Once what its page shows is read (as it was reached, mostly); not waiting long for a slow read, which then comes in after.
  const open = () => (read ? void Promise.race([read().catch(() => {}), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(onOpen)) : onOpen());
  return (
    <div className={clsx("list-item running-row", picked && "selected")} role="button" tabIndex={0} data-running={entry.key} onPointerEnter={reach} onFocus={reach} onClick={open} onKeyDown={pressed(open)}>
      {entry.state}
      {entry.kind && (
        <Tip label={entry.kindName}>
          <span className="running-kind">{entry.kind}</span>
        </Tip>
      )}
      <NameIn id={entry.key} className="label" text={entry.title} />
      {entry.preview && <code className="list-detail running-preview">{entry.preview}</code>}
      {entry.detail && <span className="list-detail">{entry.detail}</span>}
      {entry.result && (
        <span className="list-detail running-result" data-verdict={entry.result.verdict}>
          {entry.result.text}
        </span>
      )}
      {entry.meta && <span className="list-detail running-meta">{entry.meta}</span>}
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
type PartProps = { group: Group; picked: string | undefined; onFold: (open: boolean) => void; onPick: (pick: Pick) => void };

/**
 * A part of the list, as a board's group is (Kanban): its heading a row as tall as its rows, its caret where an icon would
 * be (no icon, the user's call, Dec 17), its name and how many (`.kanban-count`, no bubble), its caret over its rows' first
 * icons; clicked, it folds or opens, none in it too (pointed at and clicked as any: the user's call, Dec 17).
 */
function Part({ group: { label, entries, open }, picked, onFold, onPick }: PartProps) {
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
            <Row key={e.key} entry={e} picked={e.key === picked} onOpen={() => onPick(e.pick)} />
          ))}
        </div>
      )}
    </section>
  );
}

/** Each group open or folded, by its id; one not given, open. */
export type Folds = Partial<Record<string, boolean>>;

/** How a list's rows are grouped: by kind (the Background tab), or by their own group (a bot's Runs: by task). */
type GroupBy = "kind" | "own";

const going = (entries: Entry[]) => entries.filter((e) => e.going).sort((a, b) => b.since - a.since);
const ended = (entries: Entry[]) => entries.filter((e) => !e.going).sort((a, b) => (b.ended ?? b.since) - (a.ended ?? a.since));

/**
 * Its groups. By kind (the user's call, Dec 17: "group by bot vs bg"): Background tasks (its chat's background agents and
 * commands), then, in a task's own column, Bots (its task's reviews), each shown with none in it too, what goes first in
 * each (newest first), then what's ended (the latest to end first). By its own (a bot's Runs): its tasks, each under its
 * name ("organization tells you": a bot's page lists the swarms it reviewed, never a bot's robot by a swarm's name), the one
 * with the latest run first.
 */
function groupsOf(listed: Entry[], by: GroupBy, folds: Folds, bots: boolean): Group[] {
  const ordered = (entries: Entry[]) => [...going(entries), ...ended(entries)];
  if (by === "kind") {
    const kinds = [
      { id: "background", label: "Background tasks", entries: listed.filter((e) => e.pick.kind !== "run") },
      ...(bots ? [{ id: "bots", label: "Bots", entries: listed.filter((e) => e.pick.kind === "run") }] : []),
    ];
    return kinds.map((k) => ({ ...k, entries: ordered(k.entries), open: folds[k.id] ?? true }));
  }
  const groups = new Map<string, Group>();
  for (const e of [...listed].sort((a, b) => b.since - a.since)) {
    const { id, label } = e.group ?? { id: "", label: "" };
    const group = groups.get(id) ?? { id, label, entries: [], open: folds[id] ?? true };
    group.entries.push(e);
    groups.set(id, group);
  }
  return [...groups.values()];
}

type ListProps = { entries: Entry[]; by: GroupBy; bots?: boolean; folds: Folds; picked?: string | undefined; onFold: (folds: Folds) => void; onPick: (pick: Pick) => void; empty?: string };

/**
 * Its groups, each folding, a row each, opening its page: the Background tab's by kind (Background tasks, then Bots, there
 * with none in them too); a bot's Runs (BotPage) by task, the one in its Transcript `picked`, none yet `empty`.
 */
export function RunningList({ entries, by, bots = false, folds, picked, onFold, onPick, empty = "No runs yet" }: ListProps) {
  const listed = entries.filter((e) => e.listed);
  if (by === "own" && listed.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="messages running-page">
      <div className="messages-inner">
        {groupsOf(listed, by, folds, bots).map((group) => (
          <Part key={group.id} group={group} picked={picked} onFold={(open) => onFold({ ...folds, [group.id]: open })} onPick={onPick} />
        ))}
      </div>
    </div>
  );
}

/**
 * One's page, as a task's is from its board: Background tasks (its tab's icon, `Layers`, and its name: one button, which goes back
 * to the list) › what it is, then what it did (A run). A review's, its bot's robot and name a crumb too: clicked, the bot's page
 * (`onOpenBot`; the user's call, Dec 18: "you should also be able to click on the bot ... bring you to the bot page").
 */
function RunningItem({ pick, entry, cwd, onBack, onOpenBot, onOpenFile }: { pick: Pick; entry: Entry | undefined; cwd: string | null; onBack: () => void; onOpenBot?: ((botId: string) => void) | undefined; onOpenFile: OpenFile }) {
  const botId = entry?.botId;
  return (
    <div className="running-item">
      <div className="bar sub-bar">
        <button type="button" className="crumb" onClick={onBack}>
          <Layers size={14} className="crumb-icon" aria-hidden />
          Background tasks
        </button>
        <ChevronRight size={14} className="crumb-sep" aria-hidden />
        {botId && onOpenBot ? (
          <button type="button" className="crumb bot-crumb" onClick={() => onOpenBot(botId)}>
            {entry.bot}
            <span className="bar-title">{entry.title}</span>
          </button>
        ) : (
          <>
            {entry?.bot}
            <span className={clsx("bar-title", entry?.preview !== undefined && "running-command")}>{entry?.preview ?? entry?.title ?? ""}</span>
          </>
        )}
      </div>
      {pick.kind === "work" ? <WorkView key={pick.id} chat={pick.chat} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} /> : <ReviewRunView key={pick.id} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} />}
    </div>
  );
}

/**
 * The column's Background tab (docs/design.md, Running): its chat's background agents and commands (Background), then its
 * task's reviews (Bots), a row each, what goes first (with Stop); one clicked (`pick`), its page in the tab's place, Background
 * to the list as it was left (Kept: folded, scrolled).
 */
export function RunningTab({ owner, runs, pick, cwd, onPick, onOpenBot, onOpenFile }: { owner: string | null; runs: readonly ReviewRun[] | null; pick: RunningPick; cwd: string | null; onPick: (pick: RunningPick) => void; onOpenBot: (botId: string) => void; onOpenFile: OpenFile }) {
  const state = useAppState();
  const entries = useMemo(() => (state ? entriesOf(state, owner, runs ?? []) : []), [state, owner, runs]);
  const [folds, setFolds] = useState<Folds>({});
  const page = pick && `${pick.kind}:${pick.id}`;
  return (
    <Kept
      ids={page ? ["list", page] : ["list"]}
      shown={page ?? "list"}
      view={(id) =>
        id === "list" ? <RunningList by="kind" bots={runs !== null} entries={entries} folds={folds} onFold={setFolds} onPick={onPick} /> : pick && <RunningItem pick={pick} entry={entries.find((e) => e.key === id)} cwd={cwd} onBack={() => onPick(null)} onOpenBot={onOpenBot} onOpenFile={onOpenFile} />
      }
    />
  );
}
