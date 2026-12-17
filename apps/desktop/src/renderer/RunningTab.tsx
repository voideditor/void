import clsx from "clsx";
import { ArrowLeft, ChevronRight, Square } from "lucide-react";
import { Collapsible } from "radix-ui";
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
import { Caret } from "./ui/Caret";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";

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
  kind: ReactNode;
  kindName: string;
  /** A review's bot's robot, before its name atop its page. */
  bot?: ReactNode;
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
    title: run.reviewer,
    detail: `${run.commit.sha.slice(0, 7)} ${run.commit.subject}`,
    state: reviewerIcon(run.review),
    kind: <BotIcon color={botColor(run.reviewerId, bots)} />,
    kindName: "Reviewer",
    bot: <BotIcon color={botColor(run.reviewerId, bots)} />,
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
 * A card: its state's icon, its kind's (named by its tooltip), its words, how long it's been at it (or how long ago it ended),
 * and Stop while it goes; the one open beside the list (a bot's Runs' Transcript) picked out.
 */
function Card({ entry, picked, onOpen }: { entry: Entry; picked: boolean; onOpen: () => void }) {
  const { stop, read } = entry;
  const reach = () => void read?.().catch(() => {});
  // Once what its page shows is read (as it was reached, mostly); not waiting long for a slow read, which then comes in after.
  const open = () => (read ? void Promise.race([read().catch(() => {}), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(onOpen)) : onOpen());
  return (
    <div className={clsx("list-item card running-card", picked && "selected")} role="button" tabIndex={0} data-running={entry.key} onPointerEnter={reach} onFocus={reach} onClick={open} onKeyDown={pressed(open)}>
      {entry.state}
      <Tip label={entry.kindName}>
        <span className="running-kind">{entry.kind}</span>
      </Tip>
      {/* On a bot's Runs, its task's name: swapped in place as it changes (NameIn), as a task's name is wherever it shows. */}
      <NameIn id={entry.key} className="label" text={entry.title} />
      {entry.preview && <code className="list-detail running-preview">{entry.preview}</code>}
      {entry.detail && <span className="list-detail">{entry.detail}</span>}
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

/** A part of the list: its name, how many, and its caret, which folds it; its cards, or (none running) a quiet line saying so. */
function Part({ label, entries, open, picked, onFold, onPick }: { label: string; entries: Entry[]; open: boolean; picked: string | undefined; onFold: (open: boolean) => void; onPick: (pick: Pick) => void }) {
  return (
    <Collapsible.Root className="running-part" data-part={label} open={open} onOpenChange={onFold}>
      <Collapsible.Trigger className="running-fold">
        {label}
        <span className="count">{entries.length}</span>
        <Caret open={open} />
      </Collapsible.Trigger>
      <Collapsible.Content className="running-cards">
        {entries.length === 0 ? <p className="list-item card empty">Nothing running</p> : entries.map((e) => <Card key={e.key} entry={e} picked={e.key === picked} onOpen={() => onPick(e.pick)} />)}
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

export type Folds = { now: boolean; past: boolean };

/**
 * Running now (newest first), then Past (the latest to end first), each folding; a card each, opening its page. A bot's Runs
 * too (BotPage), the one in its Transcript `picked`.
 */
export function RunningList({ entries, folds, picked, onFold, onPick, empty = "Nothing has run yet" }: { entries: Entry[]; folds: Folds; picked?: string | undefined; onFold: (folds: Folds) => void; onPick: (pick: Pick) => void; empty?: string }) {
  const listed = entries.filter((e) => e.listed);
  if (listed.length === 0) return <EmptyState>{empty}</EmptyState>;
  const now = listed.filter((e) => e.going).sort((a, b) => b.since - a.since);
  const past = listed.filter((e) => !e.going).sort((a, b) => (b.ended ?? b.since) - (a.ended ?? a.since));
  return (
    <div className="messages running-page">
      <div className="messages-inner">
        <Part label="Running now" entries={now} open={folds.now} picked={picked} onFold={(now) => onFold({ ...folds, now })} onPick={onPick} />
        {past.length > 0 && <Part label="Past" entries={past} open={folds.past} picked={picked} onFold={(past) => onFold({ ...folds, past })} onPick={onPick} />}
      </div>
    </div>
  );
}

/** One's page, as a task's is from its board: Back and Background › what it is, then what it did (A run). */
function RunningItem({ pick, entry, cwd, onBack, onOpenFile }: { pick: Pick; entry: Entry | undefined; cwd: string | null; onBack: () => void; onOpenFile: OpenFile }) {
  return (
    <div className="running-item">
      <div className="bar sub-bar">
        <Tip label="Back to Background">
          <button type="button" className="icon-button bar-back" aria-label="Back to Background" onClick={onBack}>
            <ArrowLeft size={16} />
          </button>
        </Tip>
        <button type="button" className="crumb" onClick={onBack}>
          Background
        </button>
        <ChevronRight size={14} className="crumb-sep" aria-hidden />
        {entry?.bot}
        <span className={clsx("bar-title", entry?.preview !== undefined && "running-command")}>{entry?.preview ?? entry?.title ?? ""}</span>
      </div>
      {pick.kind === "work" ? <WorkView key={pick.id} chat={pick.chat} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} /> : <ReviewRunView key={pick.id} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} />}
    </div>
  );
}

/**
 * The column's Background tab (docs/design.md, Running): its chat's background agents and commands, and its task's reviews, a
 * card each, in Running now (with Stop) and Past (folded at first); one clicked (`pick`), its page in the tab's place, Back
 * to the list as it was left (Kept: folded, scrolled).
 */
export function RunningTab({ owner, runs, pick, cwd, onPick, onOpenFile }: { owner: string | null; runs: readonly ReviewRun[]; pick: RunningPick; cwd: string | null; onPick: (pick: RunningPick) => void; onOpenFile: OpenFile }) {
  const state = useAppState();
  const entries = useMemo(() => (state ? entriesOf(state, owner, runs) : []), [state, owner, runs]);
  const [folds, setFolds] = useState<Folds>({ now: true, past: false });
  const page = pick && `${pick.kind}:${pick.id}`;
  return (
    <Kept
      ids={page ? ["list", page] : ["list"]}
      shown={page ?? "list"}
      view={(id) =>
        id === "list" ? <RunningList entries={entries} folds={folds} onFold={setFolds} onPick={onPick} /> : pick && <RunningItem pick={pick} entry={entries.find((e) => e.key === id)} cwd={cwd} onBack={() => onPick(null)} onOpenFile={onOpenFile} />
      }
    />
  );
}
