import { ArrowUpRight, ScrollText } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { asTyped } from "../shared/instructions";
import { isSessionRoot } from "../shared/sessions";
import type { RepoReviewer, Review, ReviewRun, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { BotModel, BotTiming } from "./BotModel";
import { ReviewOnboard } from "./ReviewOnboard";
import { TabItem } from "./ChatTabs";
import { Find } from "./find/FindBar";
import { Kept, KeptPlace, KeptViews, useDrawn, useKept, useShown } from "./kept";
import { useOwnEscape } from "./NameInput";
import { updateState } from "./queries";
import { ReviewRunView } from "./ReviewRunView";
import { runEntry, RunningList, type Folds } from "./RunningTab";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { renameReview } from "./shellActions";
import { openFile, openRunning, type Panes } from "./sideTabs";
import { useTabScrollbar } from "./tabScrollbar";
import { chatsIn, folderName } from "./target";
import { BotIcon, botColor } from "./ui/BotIcon";
import { report, showError } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";
import { TabClose } from "./ui/TabClose";
import { revealRow } from "./moved";
import { EmptyState } from "./ui/EmptyState";
import "./reviews.css";

/**
 * Instructions first (the user's call, Dec 23: "instructions should come before runs tab"; Dec 22's was the other way), then
 * Learnings, nothing in it yet (Dec 24: "add a tab called Learnings dont have nyting yet in it"), then Runs (Dec 26: "learnings
 * tab should go left of runs too"). It opens on Runs still (Dec 22: Runs "the first (default) tab"), or on whichever was shown
 * last.
 */
const TABS: { value: BotTab; label: string; icon?: ReactNode }[] = [
  { value: "instructions", label: "Instructions" },
  { value: "learnings", label: "Learnings" },
  { value: "runs", label: "Runs" },
];

/** Each tab's page (`tab`, a kept one's: BotTab): Runs, the tasks it reviewed; Learnings, empty for now; Instructions, what it checks. */
function TabPage({ tab, bot, shell, runs, picked, onPick }: { tab: string; bot: RepoReviewer; shell: Shell; runs: ReturnType<typeof runsOf>; picked: string | undefined; onPick: (run: string | null) => void }) {
  if (tab === "runs") return <Runs runs={runs} bots={shell.state.repoReviewers} picked={picked} onPick={onPick} />;
  // What it's learned, not yet: "Coming soon" in its middle, as an empty pane says what it has none of (the user's call, Dec 26).
  if (tab === "learnings") return <div className="bot-learnings"><EmptyState>Coming soon</EmptyState></div>;
  return <Instructions key={bot.id} bot={bot} shell={shell} onOpenSettings={() => shell.settingsAt({ to: "add-provider" })} />;
}

/**
 * A bot's page (docs/design.md, A bot), as a task's is: its crumbs › its name; under it, its tabs: Runs, the tasks it reviewed,
 * as the Background tab lists them, and Instructions, what it checks. A run clicked opens its Transcript in a column at the
 * page's right, as a task's side column is beside its chat: under the title bar, its tab level with the page's, the split's
 * handle between; it stays as the tabs change, as that column does, till its × closes it, and as the page is left and come
 * back to (KeptBots keeps it).
 */
export function BotPage({ shell, view, crumb }: { shell: Shell; view: Extract<View, { kind: "bot" }>; crumb: ReactNode }) {
  const { state } = shell;
  const runs = useMemo(() => runsOf(state.reviewRuns, state.threads, view.botId), [state.reviewRuns, state.threads, view.botId]);
  const tabs = useDrawn(view.tab);
  // The run whose Transcript is open at its right.
  const [open, setOpen] = useState<string | null>(null);
  const bot = state.repoReviewers.find((r) => r.id === view.botId);
  if (!bot) return null;
  const picked = open === null ? undefined : runs.find(({ run }) => run.id === open);
  // Its task's page (⌘← comes back here), with this beside its chat, in its column.
  const besideTask = (threadId: string, change: (panes: Panes) => Panes) => {
    shell.setView({ kind: "thread", threadId });
    shell.openBeside(change, threadId);
  };
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        <BotIcon color={botColor(bot.id, state.repoReviewers)} />
        {/* "PR Review: " before its name, "Session: " before a session's (the user's calls, Dec 17: "so i can even follow"; every row a
            session; Dec 26, "rename them Bot -> PR Review"). */}
        {/* Its name swapped in place as it changes, as a session's (the model's, for one made with none: NameIn). */}
        <NameIn id={bot.id} className="bar-title" text={`PR Review: ${bot.name}`} />
      </header>
      <Group orientation="horizontal" className="main-split">
        <Panel id="bot" minSize="360px" className="main-pane bot-main">
          <header className="bar main-header">
            <BotTabs tab={view.tab} onPick={(tab) => shell.setView(botPage(bot, tab))} />
          </header>
          <Find id={`bot:${bot.id}:${view.tab}`} region="main" />
          {/* Each tab kept as it was left while the other's shown: its runs folded, where each is scrolled, its instructions being changed. */}
          <Kept ids={tabs} shown={view.tab} view={(tab) => <TabPage tab={tab} bot={bot} shell={shell} runs={runs} picked={picked?.run.id} onPick={setOpen} />} />
        </Panel>
        {picked && (
          <Transcript
            run={picked.run}
            session={picked.chat?.id ?? null}
            onJump={(session) => {
              besideTask(session, (p) => openRunning(p, { kind: "reveal", id: picked.run.id }));
              // Its row there, the run's, scrolled to and flashing (as a moved row does).
              revealRow(`[data-pane="side"] .running-row[data-running="run:${CSS.escape(picked.run.id)}"]`);
            }}
            onClose={() => setOpen(null)}
            onOpenFile={(file, line) => picked.chat && besideTask(picked.chat.id, (p) => openFile(p, file, line))}
          />
        )}
      </Group>
    </div>
  );
}

/** What its instructions say while they're empty (the user's call, Dec 17). */
const PLACEHOLDER = "Check each pull request for…";

/** How long typing rests before what's typed in its instructions is saved (as it is when the box is left). */
const SAVE_AFTER = 500;

/**
 * What it checks (docs/design.md, A bot), as a document, Linear's issue's way (the user's call, Dec 19, version C of the bot
 * page's: "redo the instructions page in a minimalistic descriptions and ui way"): its name as the page's title, its
 * instructions right under it, typed in at once (nothing to click to edit), saved as they're typed (a rest, or the box
 * left, or the page); at the tab's very bottom one line of what it is (when it runs, its model: BotModel, its Onboard me),
 * as a box's model sits under what's typed in it (the user's call, Dec 19: "this row shouldnt go between title and
 * instructions ... either on top or very bottom").
 */
function Instructions({ bot, shell, onOpenSettings }: { bot: RepoReviewer; shell: Shell; onOpenSettings: () => void }) {
  // What's typed, as typed, while it's typed in (what's saved is trimmed: a line just begun would go as it saves, the user's
  // call, Dec 17: "truncates newlines if u stop typing"); left, the bot's own again, so a change made elsewhere shows.
  const [typed, setTyped] = useState<string | null>(null);
  const pending = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  // Its bot's (the page keys it by its id), so the timer and the page's leaving can call it.
  const save = useCallback(async () => {
    window.clearTimeout(timer.current);
    const text = pending.current;
    pending.current = null;
    if (text === null) return;
    await updateState(() => api.setRepoReviewerInstructions(bot.id, text)).then(
      () => pending.current === null && document.activeElement !== box.current && setTyped(null),
      (err: unknown) => showError("Couldn’t save the instructions", err),
    );
  }, [bot.id]);
  // Its tab or its page left, or gone: what's typed is saved, and one still called New bot is named by it (main's nameNewBot),
  // written by now: not as it's typed, nor as its box alone is left, its own name maybe the next thing typed.
  const shown = useShown();
  useEffect(() => {
    if (!shown) return;
    return () => void save().then(() => api.nameRepoReviewer(bot.id)).catch(report);
  }, [shown, save, bot.id]);
  const change = (text: string) => {
    pending.current = text;
    setTyped(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), SAVE_AFTER);
  };
  // Left: saved if anything's waiting (the bot's own shown once it is), else the bot's own at once.
  const leave = () => (pending.current === null ? setTyped(null) : void save());
  // Pressed anywhere in its tab, not just on its words (the user's call, Dec 17: "clicking anywhere in the instructions
  // should focus"): typing in it, at its end, as a page's editor does (Linear's description, Notes).
  const typeAtEnd = (e: MouseEvent<HTMLDivElement>) => {
    const field = box.current;
    // Its Onboard me and its model's picker take their own press; so does a dialog or menu opened from one, whose
    // presses come here too (React's, through its portal) though it's drawn elsewhere.
    if (!field || e.target === field || !(e.target instanceof Element) || !e.currentTarget.contains(e.target) || e.target.closest("button, input, .bot-onboard")) return;
    e.preventDefault();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  };
  return (
    <div className="bot-instructions" onMouseDown={typeAtEnd}>
      <BotTitle bot={bot} />
      <textarea ref={box} className="bot-instructions-box" aria-label="Instructions" placeholder={PLACEHOLDER} value={typed ?? asTyped(bot.instructions)} spellCheck={false} onChange={(e) => change(e.target.value)} onBlur={leave} />
      <div className="bot-instructions-foot">
        <BotTiming bot={bot} />
        <BotModel bot={bot} onOpenSettings={onOpenSettings} />
        <ReviewOnboard bot={bot} shell={shell} />
      </div>
    </div>
  );
}

/**
 * Its name, its page's title, typed in place as Linear's issue title is (the user's call, Dec 19: "you can't edit the title of
 * the bot? fix"): always a field, no mode to go into, looking as the title does; Enter or leaving it saves (renameReview, as its
 * board row's Rename does), Escape puts its name back, emptied its name stays. Its name changed elsewhere (the model naming
 * it, a rename on the board) shows while it isn't being typed in.
 */
function BotTitle({ bot }: { bot: RepoReviewer }) {
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string | null>(null);
  // Escape's: left, nothing saved.
  const kept = useRef(false);
  useOwnEscape(field);
  const leave = (raw: string) => {
    setTyped(null);
    if (kept.current) {
      kept.current = false;
      return;
    }
    const name = raw.replace(/\s+/g, " ").trim();
    if (name && name !== bot.name) renameReview(bot.id, name);
  };
  return (
    <input
      ref={field}
      className="bot-instructions-title"
      aria-label="Name"
      placeholder="Name"
      spellCheck={false}
      value={typed ?? bot.name}
      onChange={(e) => setTyped(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") {
          kept.current = true;
          e.currentTarget.blur();
        }
      }}
      onBlur={(e) => leave(e.currentTarget.value)}
    />
  );
}

/** How many bots' pages stay drawn once shown: shown again, one is put back as it was left. */
const KEPT_BOTS = 4;

/**
 * Bots' pages shown last, each kept as it was left (docs/design.md, As it was left): its tab, its runs folded, the run whose
 * Transcript is open at its right, where each is scrolled, its instructions being changed. The one shown goes in the page,
 * in its board's place.
 */
export function KeptBots({ shell, crumb }: { shell: Shell; crumb: ReactNode }) {
  const { view, state } = shell;
  const shown = view.kind === "bot" ? view.botId : undefined;
  const { kept, boxes } = useKept(shown, (id) => state.repoReviewers.some((r) => r.id === id), KEPT_BOTS);
  const page = (id: string) => (view.kind === "bot" && view.botId === id ? <BotPage shell={shell} view={view} crumb={crumb} /> : undefined);
  return (
    <>
      {shown && <KeptPlace box={boxes.get(shown) ?? null} />}
      <KeptViews kept={kept} boxes={boxes} shown={shown} view={page} />
    </>
  );
}

/** Its tabs, as a task's are (MainTabs): Instructions, Learnings, then Runs. */
function BotTabs({ tab, onPick }: { tab: BotTab; onPick: (tab: BotTab) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  // Picked from the keyboard (a click picks it as it's clicked: TabItem).
  const picked = (value: string) => {
    const to = TABS.find((t) => t.value === value);
    if (to) onPick(to.value);
  };
  return (
    <Tabs.Root className="main-tabs" value={tab} activationMode="manual" onValueChange={picked}>
      <Tabs.List ref={list} className="main-tab-list" aria-label="The PR review's instructions, learnings and runs" {...scrollbar.events}>
        {TABS.map(({ value, label, icon }) => (
          <TabItem key={value} value={value} label={label} icon={icon} selected={value === tab} onPick={() => onPick(value)} />
        ))}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

/**
 * A bot's runs, newest first, each with its task: the session's own chat working in its worktree (its Main agent: no role, no
 * link to another's), looked for once a task, and its title; with none, its worktree's name.
 */
function runsOf(reviewRuns: ReviewRun[], threads: ThreadInfo[], botId: string) {
  const chats = new Map<string, ThreadInfo | undefined>();
  const chatOf = (task: string) => {
    if (!chats.has(task)) chats.set(task, chatsIn(threads, task).find(isSessionRoot));
    return chats.get(task);
  };
  return reviewRuns
    .filter((r) => r.reviewerId === botId)
    .reverse()
    .map((run) => {
      const chat = chatOf(run.task);
      return { run, chat, title: chat?.title ?? folderName(run.task) };
    });
}

/** A bot's runs, each with its task's chat (if it has one) and its title. */
type BotRun = ReturnType<typeof runsOf>[number];

const VERDICT_WORD: Record<Review["state"], string> = { running: "Reviewing", passed: "Passed", failed: "Failed", canceled: "Canceled", none: "No verdict" };

/** What a review found, on its row after its verdict's word, where it gave one; a pass's nothing (the user's call, Dec 18: "just say Passed"). */
const findingOf = (review: Review) => (review.state !== "passed" && "summary" in review && review.summary ? { verdict: review.state, text: review.summary } : null);

/**
 * The tasks a bot reviewed (RunningList, by their own group): each swarm under its name, its rows this bot's reviews of its
 * commits, each the row that review has in its session's Background tab (runEntry, drawn by the one Row): its verdict's
 * icon, its bot's robot, its words, and at its right which commit and when (the user's call, Dec 22: "exactly as it appears
 * in the other place ... make sure those two places are synced"). Its words alone are this page's: how it came out and what
 * it found, where there it's the bot's name, which here is the page's own. The one whose Transcript is open picked out; one
 * clicked, its Transcript open (BotPage). None yet: Empty.
 */
function Runs({ runs, bots, picked, onPick }: { runs: BotRun[]; bots: RepoReviewer[]; picked: string | undefined; onPick: (id: string) => void }) {
  // A run is a commit of its task's, under the task's name, by its short id alone, no subject (the user's call, Dec 18:
  // "leave out the commit description just the commit and Passed:/Failed:"), "Commit: " before it (runEntry's `meta`).
  const entries = useMemo(() => runs.map(({ run, title }) => {
    const found = findingOf(run.review);
    return { ...runEntry(run, bots), title: VERDICT_WORD[run.review.state], ...(found && { result: found }), group: { id: run.task, label: `Session: ${title}` } };
  }), [runs, bots]);
  const [folds, setFolds] = useState<Folds>({});
  return <RunningList by="own" entries={entries} folds={folds} picked={picked && `run:${picked}`} onFold={setFolds} onPick={(pick) => onPick(pick.id)} />;
}

/**
 * A run's Transcript, in the column at the page's right as a task's side column is (its tab, its ×, the split's handle). Atop
 * it one link, Jump to session (the user's call, Dec 22: "just write 'Jump to session' and delete the second weird link"),
 * `ArrowUpRight` after it: its task's page (`session`, its chat; no link for a task that's gone), its column's Background tab
 * open on its list, not on this run (the user's call, Dec 18: "it should have Background tab open not to the bot though").
 * Which session it is, and which commit, its row beside this says. Then what that tab shows of it (A run).
 */
function Transcript({ run, session, onJump, onClose, onOpenFile }: { run: ReviewRun; session: string | null; onJump: (session: string) => void; onClose: () => void; onOpenFile: (file: string, line: number | null) => void }) {
  return (
    <>
      <Separator className="split-handle" />
      <Panel id="transcript" defaultSize="45%" minSize="280px">
        <section className="pane side bot-transcript" aria-label="Transcript" data-pane="side">
          <div className="bar side-tabs">
            <div className="side-tab-list">
              <div className="side-tab selected">
                <span className="side-tab-main">
                  <ScrollText size={13} />
                  <span className="label">Transcript</span>
                </span>
                <TabClose kind="side" label="Transcript" onClose={onClose} />
              </div>
            </div>
          </div>
          <div className="side-body">
            {session !== null && (
              <div className="bar sub-bar">
                <button type="button" className="crumb go-to" onClick={() => onJump(session)}>
                  <span className="label">Jump to session</span>
                  <ArrowUpRight size={14} aria-hidden />
                </button>
              </div>
            )}
            <ReviewRunView key={run.id} id={run.id} cwd={run.task} onOpenFile={onOpenFile} />
            <Find id={`transcript:${run.id}`} region="side" />
          </div>
        </section>
      </Panel>
    </>
  );
}
