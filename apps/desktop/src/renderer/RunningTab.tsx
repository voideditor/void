import clsx from "clsx";
import { ArrowLeft, ArrowUpRight, ChevronDown, Sparkles, Square, SquareTerminal } from "lucide-react";
import { useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Popover } from "radix-ui";
import type { AppState, RepoReviewer, ReviewRun, WorkItem } from "../shared/types";
import { api } from "./api";
import { FilterButton, useFilter, type Facet, type Filtering } from "./Filter";
import { reviewerIcon } from "./reviewIcons";
import { Kept } from "./kept";
import { CopyButton } from "./Markdown";
import { revealRow } from "./moved";
import { usePopupBounds } from "./popups";
import { readRun, ReviewRunView } from "./ReviewRunView";
import { useAppState } from "./queries";
import { workIcon } from "./Running";
import { StateIcon, WorkView } from "./RunView";
import type { RunningPick } from "./sideTabs";
import { Stopwatch } from "./Stopwatch";
import { Tip } from "./Tip";
import { commandPreview } from "./ToolCall";
import { ago } from "./time";
import { BotIcon, botColor } from "./ui/BotIcon";
import { NameIn } from "./ui/NameIn";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";
import { FoldHeading } from "./ui/ExpandButton";

type Pick = Exclude<RunningPick, null | { kind: "reveal" }>;
type OpenFile = (file: string, line: number | null) => void;

/**
 * One of what's run beside the chat: its card's icons and words (its kind's icon named by its tooltip), whether it's at it,
 * since and till when, what opens it, and its Stop. `listed`: on the list (a background agent or command, or a review; one a
 * reply waited on is a call in the chat, its page opened only from its line there).
 */
interface Entry {
  key: string;
  pick: Pick;
  /** Its type, which the Background tab's filter picks by: a background agent, a background command, or a bot's review. */
  type: "agent" | "command" | "bot";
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
  /** A review's bot's robot, before its name atop its page. */
  bot?: ReactNode;
  /** The group it's listed under where a list groups by its own (a bot's Runs: its pull request's title, and its number after it). */
  group?: { id: string; label: string; number?: string };
  /**
   * A review's verdict, where its row says it (a bot's Runs): its icon, in its color, right before its word, after the bot's name
   * (the user's call, Dec 31: "this reviewer icon should go near the verdict because it literally represents what the verdict
   * is"); its state's then not at the row's end too.
   */
  verdict?: { icon: ReactNode; word: string };
  /** What its review found, after its verdict's word (a bot's Runs: a fail's what it found), as any detail is. */
  result?: { verdict: string; text: string };
  /** Which commit, at its right before when (a review's): a row's id, as a commit list has it, lined up row to row. */
  meta?: string;
  /** A bot's Runs' commit, in `meta`'s place: whose computer ran it, a teammate's, then its short id, its tooltip saying what that is. */
  commit?: { sha: string; by?: string | undefined };
  stop?: () => void;
  /** What its page shows, read as its card's reached (pointed at, or by the keyboard): clicked, its page shows whole. */
  read?: () => Promise<unknown>;
}

/** A background agent or command of `chat`'s: what it's for (a command: its program) and Stop while it runs. */
function workEntry(chat: string, w: WorkItem): Entry {
  const going = w.endedAt === null;
  const command = w.kind === "command";
  const Icon = workIcon(w);
  return {
    key: `work:${w.id}`,
    pick: { kind: "work", chat, id: w.id },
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

/**
 * A review of a commit of the task's (a PR reviewer's run): its verdict, its bot (Bot icon), and the commit. A bot's Runs
 * list it from this too, with words of their own (BotPage), so a review's row looks the same in both.
 */
export function runEntry(run: ReviewRun, bots: readonly RepoReviewer[]): Entry {
  const going = run.review.state === "running";
  return {
    key: `run:${run.id}`,
    pick: { kind: "run", id: run.id },
    type: "bot",
    listed: true,
    going,
    since: run.at,
    // One from before runs kept when they ended, by when it began.
    ended: going ? null : (run.ended ?? run.at),
    title: run.reviewer,
    // The commit by its short id alone (no subject: read as a task's, the user's call, Dec 17), at the row's right, before
    // when, lined up row to row (a status's icon and words lead a row; an id's at its end: the user's call, Dec 18).
    meta: `Commit: ${run.commit.sha.slice(0, 7)}`,
    state: reviewerIcon(run.review),
    kind: <BotIcon color={botColor(run.reviewerId, bots)} />,
    kindName: "PR bot",
    bot: <BotIcon color={botColor(run.reviewerId, bots)} />,
    // Here, not on a teammate's computer.
    ...(going && !run.by && { stop: () => void api.stopReview(run.id).catch(report) }),
    read: () => readRun(run),
  };
}

/** What's run beside the column's chat (`owner`): its own and its side chats' background agents and commands, and its task's reviews. */
function entriesOf(state: AppState, owner: string | null, runs: readonly ReviewRun[]): Entry[] {
  const chats = owner === null ? [] : [owner, ...state.threads.filter((t) => t.sideOf === owner).map((t) => t.id)];
  return [...chats.flatMap((chat) => (state.work[chat] ?? []).map((w) => workEntry(chat, w))), ...runs.map((run) => runEntry(run, state.repoReviewers))];
}

/** How many of them are going, as the list's Running heading counts them unfiltered: the New tab says it after Background. */
export function useRunningCount(owner: string | null, runs: readonly ReviewRun[] | null): number {
  const state = useAppState();
  return useMemo(() => (state ? entriesOf(state, owner, runs ?? []).filter((e) => e.listed && e.going).length : 0), [state, owner, runs]);
}

/** Enter or Space on a card (not a button: Stop's in it), as a click. */
const pressed = (open: () => void) => (e: KeyboardEvent) => {
  if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  open();
};

/**
 * A row, as a board's is (36 tall, touching the next): a level in from its heading, its kind's icon 12 past its heading's
 * name (named by its tooltip), then its words; how long it's been at it (or how long ago it ended), Stop while
 * it goes, and its state at its right end, 12 in, as a board row's; the one open beside the list (a bot's Runs' pull request)
 * picked out. A review on its bot's Runs says its verdict after its bot's name instead, its icon with its word.
 */
function Row({ entry, picked, onOpen }: { entry: Entry; picked: boolean; onOpen: () => void }) {
  const { stop, read } = entry;
  const reach = () => void read?.().catch(() => {});
  // Once what its page shows is read (as it was reached, mostly); not waiting long for a slow read, which then comes in after.
  const open = () => (read ? void Promise.race([read().catch(() => {}), new Promise((wait) => setTimeout(wait, 150))]).finally(() => flushSync(onOpen)) : onOpen());
  return (
    <div className={clsx("list-item running-row", picked && "selected")} role="button" tabIndex={0} data-running={entry.key} onPointerEnter={reach} onFocus={reach} onClick={open} onKeyDown={pressed(open)}>
      <Tip label={entry.kindName}>
        <span className="running-kind">{entry.kind}</span>
      </Tip>
      <NameIn id={entry.key} className={clsx("label", entry.type === "command" && "running-preview")} text={entry.title} />
      {entry.verdict && (
        <span className="running-verdict">
          {entry.verdict.icon}
          <span className="label">{entry.verdict.word}</span>
        </span>
      )}
      {entry.result && <RunResult {...entry.result} />}
      {entry.meta && <span className="list-detail running-meta">{entry.meta}</span>}
      {entry.commit && <RunCommit {...entry.commit} />}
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
      {/* Its state rightmost, as every status is (the user's call, Dec 24: "status indicator dot everywhere should ALWAYS be on
          rhs rightmost part"), but where its verdict says it with its word. */}
      {!entry.verdict && entry.state}
    </div>
  );
}

function RunResult({ verdict, text }: { verdict: string; text: string }) {
  const said = <span className="list-detail running-result" data-verdict={verdict}>{text}</span>;
  // Why there's no verdict isn't on the pull request a click on its row opens: cut short, it's whole in its tooltip.
  return verdict === "none" ? <Tip cut label={<bdi>{text.slice(0, 600)}</bdi>}>{said}</Tip> : said;
}

/**
 * A review's commit on its bot's Runs, at its right before when: the teammate whose computer ran it (none, this one), then its
 * short id, "Commit" its tooltip (the user's call, Dec 31: "whatever this hash is i have no idea ... there should probably be a
 * tooltip for it").
 */
function RunCommit({ sha, by }: { sha: string; by?: string | undefined }) {
  return (
    <>
      {by && <span className="list-detail running-by">{by}</span>}
      {by && <span className="list-detail running-dot" aria-hidden>·</span>}
      <Tip label="Commit">
        <span className="list-detail running-meta running-sha">{sha}</span>
      </Tip>
    </>
  );
}

/**
 * A group of the list: its id (its fold's), its name, its rows, and whether it's open; `counted`, how many it has after its name (a
 * time's: Running, Past), or its `number` there (a pull request's).
 */
type Group = { id: string; label: string; number?: string | undefined; counted: boolean; entries: Entry[]; open: boolean };
type PartProps = { group: Group; /** At its heading's right end: its filter. */ tools: ReactNode; picked: string | undefined; onFold: (open: boolean) => void; onPick: (pick: Pick) => void };

/**
 * A part of the list, as a board's group is (Kanban): its heading a row as tall as its rows, its name and how many
 * (`.kanban-count`, no bubble), then its caret, no icon (the user's calls, Dec 17 and 27); clicked, it folds or opens, none
 * in it too (Dec 17). A pull request's (a bot's Runs) is its title, then its number, no count (the user's call, Dec 31: "why is
 * there a number here ... there shouldn't be a count").
 */
function Part({ group: { label, number, counted, entries, open }, tools, picked, onFold, onPick }: PartProps) {
  return (
    <section className="kanban-group running-part" data-part={label}>
      <FoldHeading name={label} {...(counted ? { count: entries.length } : { number })} open={open} onToggle={() => onFold(!open)} />
      {tools && <div className="heading-tools">{tools}</div>}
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

/** How a list's rows are grouped: by time (the Background tab), or by their own group (a bot's Runs: by task). */
type GroupBy = "time" | "own";

const going = (entries: Entry[]) => entries.filter((e) => e.going).sort((a, b) => b.since - a.since);
const ended = (entries: Entry[]) => entries.filter((e) => !e.going).sort((a, b) => (b.ended ?? b.since) - (a.ended ?? a.since));

/**
 * Its groups. By time (the user's call, Dec 20: all kinds together, each row's kind's icon saying which): Running (what
 * still goes: background agents and commands, and reviews, newest first), then Past (what's ended, the latest to end first),
 * each shown with none in it too. By its own (a bot's Runs): its tasks, each under its name ("organization tells you": a
 * bot's page lists the swarms it reviewed), the one with the latest run first.
 */
function groupsOf(listed: Entry[], by: GroupBy, folds: Folds): Group[] {
  if (by === "time") {
    const times = [
      { id: "running", label: "Running", entries: going(listed) },
      { id: "past", label: "Past", entries: ended(listed) },
    ];
    return times.map((t) => ({ ...t, counted: true, open: folds[t.id] ?? true }));
  }
  const groups = new Map<string, Group>();
  for (const e of [...listed].sort((a, b) => b.since - a.since)) {
    const { id, label, number } = e.group ?? { id: "", label: "" };
    const group = groups.get(id) ?? { id, label, number, counted: false, entries: [], open: folds[id] ?? true };
    group.entries.push(e);
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** What the Background tab's filter tells its rows apart by (the user's call, Dec 20: "filter by type"): each its rows' own icon. */
const TYPES: Facet[] = [{
  id: "type",
  choices: [
    { key: "agent", name: "Agents", icon: <Sparkles size={14} /> },
    { key: "command", name: "Commands", icon: <SquareTerminal size={14} /> },
    { key: "bot", name: "PR bots", icon: <BotIcon color={undefined} /> },
  ],
}];

/** Each group's filter, by its id: the Background tab's two (the user's call, Dec 27: "both running and past should have a filter icon"). */
type Filters = Readonly<Record<string, Filtering>>;
const UNFILTERED: Filters = {};

type ListProps = { entries: Entry[]; by: GroupBy; filters?: Filters; folds: Folds; picked?: string | undefined; onFold: (folds: Folds) => void; onPick: (pick: Pick) => void; empty?: string };

/**
 * Its groups, each folding, a row each, opening its page: the Background tab's by time (Running, then Past, there with
 * none in them too); a bot's Runs (BotPage) by task, the one in its Transcript `picked`, none yet `empty`.
 */
export function RunningList({ entries, by, filters = UNFILTERED, folds, picked, onFold, onPick, empty = "No runs yet" }: ListProps) {
  const listed = entries.filter((e) => e.listed);
  if (by === "own" && listed.length === 0) return <EmptyState>{empty}</EmptyState>;
  return (
    <div className="messages running-page">
      <div className="messages-inner">
        {groupsOf(listed, by, folds).map((group) => {
          const filter = filters[group.id];
          const kept = filter ? { ...group, entries: group.entries.filter((e) => filter.keeps({ type: [e.type] })) } : group;
          return <Part key={group.id} group={kept} tools={filter && <FilterButton filter={filter} small />} picked={picked} onFold={(open) => onFold({ ...folds, [group.id]: open })} onPick={onPick} />;
        })}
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

/** Goes to a bot's page, on its Runs, the row of its review `run` flashing. */
export type OpenBot = (id: string, run: string) => void;

/** The bot whose review `pick` is, unless it's been deleted since; none for one from before pull requests alone were reviewed, which its Runs don't list. */
function useBotOf(pick: Pick): string | undefined {
  const state = useAppState();
  const run = pick.kind === "run" ? state?.reviewRuns.find((r) => r.id === pick.id && r.pr) : undefined;
  return state?.repoReviewers.find((b) => b.id === run?.reviewerId)?.id;
}

/**
 * One's page, as a task's is from its board: ← Background (Back's arrow and its name: one button, which goes back to the
 * list; the user's call, Dec 22: "remoev the background icon ... and replace it
 * with a back button") › what it is, then what it did (A run). A review's, its bot's robot and name, words alone (the user's call,
 * Dec 22: a link there was "too confusing"), and at the right Jump to PR bot, as its bot's page has Jump to session (Andrew's call,
 * Dec 29), while there's one to go to.
 */
function RunningItem({ pick, entry, cwd, onBack, onOpenFile, onOpenBot }: { pick: Pick; entry: Entry | undefined; cwd: string | null; onBack: () => void; onOpenFile: OpenFile; onOpenBot: OpenBot }) {
  const bot = useBotOf(pick);
  const title = entry?.command !== undefined ? <CommandCrumb title={entry.title} command={entry.command} /> : <>{entry?.bot}<span className="bar-title">{entry?.title}</span></>;
  return (
    <div className="running-item">
      <div className="bar sub-bar">
        <button type="button" className="crumb" onClick={onBack}>
          <ArrowLeft size={16} className="crumb-arrow" aria-hidden />
          Background
        </button>
        <CrumbSeparator />
        {title}
        {bot && (
          <Tip label="Jump to PR bot" cut>
            <button type="button" className="crumb go-to at-end" onClick={() => onOpenBot(bot, pick.id)}>
              <span className="label">Jump to PR bot</span>
              <ArrowUpRight size={14} aria-hidden />
            </button>
          </Tip>
        )}
      </div>
      {pick.kind === "work" ? <WorkView key={pick.id} chat={pick.chat} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} /> : <ReviewRunView key={pick.id} id={pick.id} cwd={cwd} onOpenFile={onOpenFile} />}
    </div>
  );
}

/**
 * The column's Background tab (docs/design.md, Running): its chat's background agents and commands and its task's reviews,
 * together, what goes (Running, with Stop), then what's ended (Past), a row each; one clicked (`pick`), its page in the
 * tab's place, Background to the list as it was left (Kept: folded, scrolled), the row come back from flashing there as a
 * moved row does (Moved rows; the user's call, Dec 22: "highlights the thing in a blue pang").
 */
export function RunningTab({ owner, runs, pick: requested, cwd, onPick, onOpenFile, onOpenBot }: { owner: string | null; runs: readonly ReviewRun[] | null; pick: RunningPick; cwd: string | null; onPick: (pick: RunningPick) => void; onOpenFile: OpenFile; onOpenBot: OpenBot }) {
  const state = useAppState();
  const entries = useMemo(() => (state ? entriesOf(state, owner, runs ?? []) : []), [state, owner, runs]);
  const [folds, setFolds] = useState<Folds>({ past: false });
  const filters = { running: useFilter(`background:${owner}:running`, TYPES), past: useFilter(`background:${owner}:past`, TYPES) };
  // A review's Jump to session reveals its row even if its group is folded or filtered out. Do this once per request,
  // so the user can immediately fold it again. Opening the tab normally leaves both choices alone.
  const [revealed, setRevealed] = useState<RunningPick>(null);
  if (requested?.kind === "reveal" && requested !== revealed) {
    const run = runs?.find((r) => r.id === requested.id);
    if (run) {
      setRevealed(requested);
      const group = run.review.state === "running" ? "running" : "past";
      setFolds({ ...folds, [group]: true });
      if (!filters[group].keeps({ type: ["bot"] })) filters[group].clear();
    }
  }
  const pick = requested?.kind === "reveal" ? null : requested;
  const page = pick && `${pick.kind}:${pick.id}`;
  const back = (key: string) => {
    onPick(null);
    revealRow(`[data-pane="side"] .running-row[data-running="${CSS.escape(key)}"]`);
  };
  return (
    <Kept
      ids={page ? ["list", page] : ["list"]}
      shown={page ?? "list"}
      view={(id) =>
        id === "list" ? <RunningList by="time" filters={filters} entries={entries} folds={folds} onFold={setFolds} onPick={onPick} /> : pick && <RunningItem pick={pick} entry={entries.find((e) => e.key === id)} cwd={cwd} onBack={() => back(id)} onOpenFile={onOpenFile} onOpenBot={onOpenBot} />
      }
    />
  );
}
