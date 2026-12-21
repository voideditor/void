import { ArrowUpRight, ScrollText } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { asTyped } from "../shared/instructions";
import type { RepoReviewer, Review, ReviewRun, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { BotModel } from "./BotModel";
import { BotOnboard } from "./BotOnboard";
import { TabItem } from "./ChatTabs";
import { commitsQuery, diffQuery } from "./DiffView";
import { Find } from "./find/FindBar";
import { Kept, KeptPlace, KeptViews, useDrawn, useKept } from "./kept";
import { useOwnEscape } from "./NameInput";
import { queryClient, updateState } from "./queries";
import { ReviewRunView } from "./ReviewRunView";
import { runEntry, RunningList, type Folds } from "./RunningTab";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { renameBot } from "./shellActions";
import { openCommit, openFile, openRunning, type Panes } from "./sideTabs";
import { useTabScrollbar } from "./tabScrollbar";
import { chatsIn, folderName } from "./target";
import { BotIcon, botColor } from "./ui/BotIcon";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { showError } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";
import { TabClose } from "./ui/TabClose";
import { revealRow } from "./moved";

const TABS: { value: BotTab; label: string; icon?: ReactNode }[] = [
  { value: "instructions", label: "Instructions" },
  { value: "runs", label: "Runs" },
];

/**
 * A bot's page (docs/design.md, A bot), as a task's is: its crumbs › its name; under it, its tabs: Instructions, what it checks as
 * a chat, and Runs, the tasks it reviewed, as the Background tab lists them. One clicked opens its Transcript in a column at the page's right, as a task's side column is
 * beside its chat: under the title bar, its tab level with the page's, the split's handle between; it stays as the tabs
 * change, as that column does, till its × closes it, and as the page is left and come back to (KeptBots keeps it).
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
    shell.openFrom({ kind: "thread", threadId });
    shell.openBeside(change, threadId);
  };
  // Go to commit: its task's page, its column's Changes on that commit, once its changes (and its branch's commits, which
  // name it) are read, so the tab shows them from its first frame, as Changes does as it opens (nothing blank, no "0 files").
  const goToCommit = (chat: string, run: ReviewRun) => {
    const read = [queryClient.ensureQueryData(diffQuery(run.task, run.commit.sha)), queryClient.ensureQueryData(commitsQuery(run.task))];
    void Promise.allSettled(read).then(() => besideTask(chat, (p) => openCommit(p, run.commit.sha)));
  };
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        <BotIcon color={botColor(bot.id, state.repoReviewers)} />
        {/* "Bot: " before its name, "Session: " before a session's (the user's calls, Dec 17: "so i can even follow"; every row a session). */}
        {/* Its name swapped in place as it changes, as a session's (the model's, for one made with none: NameIn). */}
        <NameIn id={bot.id} className="bar-title" text={`Bot: ${bot.name}`} />
      </header>
      <Group orientation="horizontal" className="main-split">
        <Panel id="bot" minSize="360px" className="main-pane bot-main">
          <header className="bar main-header">
            <BotTabs tab={view.tab} onPick={(tab) => shell.setView(botPage(bot, tab))} />
          </header>
          <Find id={`bot:${bot.id}:${view.tab}`} region="main" />
          {/* Each tab kept as it was left while the other's shown: its runs folded, where each is scrolled, its instructions being changed. */}
          <Kept
            ids={tabs}
            shown={view.tab}
            view={(tab) =>
              tab === "runs" ? (
                <Runs runs={runs} bots={state.repoReviewers} picked={picked?.run.id} onPick={setOpen} />
              ) : (
                <Instructions key={bot.id} bot={bot} shell={shell} onOpenSettings={() => shell.settingsAt({ to: "add-provider" })} />
              )
            }
          />
        </Panel>
        {picked && (
          <Transcript
            run={picked.run}
            task={picked.chat ? picked.title : null}
            onGo={() => {
              if (!picked.chat) return;
              besideTask(picked.chat.id, (p) => openRunning(p, null));
              // Its row there, the run's, scrolled to and flashing (as a moved row does).
              revealRow(`[data-pane="side"] .running-row[data-running="run:${CSS.escape(picked.run.id)}"]`);
            }}
            onCommit={() => picked.chat && goToCommit(picked.chat.id, picked.run)}
            onClose={() => setOpen(null)}
            onOpenFile={(file, line) => picked.chat && besideTask(picked.chat.id, (p) => openFile(p, file, line))}
          />
        )}
      </Group>
    </div>
  );
}

/** What its instructions say while they're empty: the box's own words for a Review bot (NewChat's HINT; the user's call, Dec 17). */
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
  const save = useCallback(() => {
    window.clearTimeout(timer.current);
    const text = pending.current;
    pending.current = null;
    if (text === null) return;
    updateState(() => api.setRepoReviewerInstructions(bot.id, text)).then(
      () => pending.current === null && document.activeElement !== box.current && setTyped(null),
      (err: unknown) => showError("Couldn’t save the instructions", err),
    );
  }, [bot.id]);
  // The page gone (or this bot's), what's typed is saved.
  useEffect(() => save, [save]);
  const change = (text: string) => {
    pending.current = text;
    setTyped(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(save, SAVE_AFTER);
  };
  // Left: saved if anything's waiting (the bot's own shown once it is), else the bot's own at once.
  const leave = () => (pending.current === null ? setTyped(null) : save());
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
        <span className="bot-instructions-note">
          <BotIcon color={undefined} size={14} />
          <span className="label">Runs when sessions finish</span>
        </span>
        <BotModel bot={bot} onOpenSettings={onOpenSettings} />
        <BotOnboard bot={bot} shell={shell} />
      </div>
    </div>
  );
}

/**
 * Its name, its page's title, typed in place as Linear's issue title is (the user's call, Dec 19: "you can't edit the title of
 * the bot? fix"): always a field, no mode to go into, looking as the title does; Enter or leaving it saves (renameBot, as its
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
    if (name && name !== bot.name) renameBot(bot.id, name);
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

/** Its tabs, as a task's are (MainTabs): Instructions, then Runs. */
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
      <Tabs.List ref={list} className="main-tab-list" aria-label="The bot's instructions, or its runs" {...scrollbar.events}>
        {TABS.map(({ value, label, icon }) => (
          <TabItem key={value} value={value} label={label} icon={icon} selected={value === tab} onPick={() => onPick(value)} />
        ))}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

/**
 * A bot's runs, newest first, each with its task: its own chat (its first with no role: its Main agent), looked for once
 * a task, and its title; with none, its worktree's name.
 */
function runsOf(reviewRuns: ReviewRun[], threads: ThreadInfo[], botId: string) {
  const chats = new Map<string, ThreadInfo | undefined>();
  const chatOf = (task: string) => {
    if (!chats.has(task)) chats.set(task, chatsIn(threads, task).find((t) => !t.role));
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
 * commits, each its status first, its icon and word together (Passed, Failed), then what it found, and at its right which
 * commit and when (the user's call, Dec 18: "the ordering ... is weird and inconsistent": a status's icon and its words one
 * thing, at a row's start, its words in the row's own color; an id at its end, lined up as a commit list's are),
 * no robot by them: the page is the bot's (the user's call, Dec 17: never a bot's robot by a swarm's name). The one whose
 * Transcript is open picked out; one clicked, its Transcript open (BotPage). None yet: Empty.
 */
function Runs({ runs, bots, picked, onPick }: { runs: BotRun[]; bots: RepoReviewer[]; picked: string | undefined; onPick: (id: string) => void }) {
  // Its robot's in the page's title, not again by each run: a run is a commit of its task's, under the task's name, by its
  // short id alone, no subject (the user's call, Dec 18: "leave out the commit description just the commit and
  // Passed:/Failed:"), "Commit: " before it (runEntry's `meta`).
  const entries = useMemo(() => runs.map(({ run, title }) => {
    const { bot: _bot, kind: _kind, kindName: _name, ...entry } = runEntry(run, bots);
    const found = findingOf(run.review);
    return { ...entry, title: VERDICT_WORD[run.review.state], ...(found && { result: found }), group: { id: run.task, label: `Session: ${title}` } };
  }), [runs, bots]);
  const [folds, setFolds] = useState<Folds>({});
  return <RunningList by="own" entries={entries} folds={folds} picked={picked && `run:${picked}`} onFold={setFolds} onPick={(pick) => onPick(pick.id)} />;
}

/**
 * A run's Transcript, in the column at the page's right as a task's side column is (its tab, its ×, the split's handle). Atop
 * it, as atop a run's page in a task's Background tasks tab, its breadcrumbs (the user's call, Dec 18: "instead of having go to
 * session, go to commit, it shows up as breadcrumbs"): Session: its task (`task`, its title; none for a task that's gone), its
 * page with its column's Background tasks tab open on its list, not on this run (the user's call, Dec 18: "it should have
 * Background tasks tab open not to the bot though"); › Commit: its short id, its page with its column's Changes on that
 * commit; each with `ArrowUpRight` after it, a link's (the user's call, Dec 18: "write a link icon to their right").
 * Then what that tab shows of it (A run).
 */
function Transcript({ run, task, onGo, onCommit, onClose, onOpenFile }: { run: ReviewRun; task: string | null; onGo: () => void; onCommit: () => void; onClose: () => void; onOpenFile: (file: string, line: number | null) => void }) {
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
            {task !== null && (
              <div className="bar sub-bar run-crumbs">
                <button type="button" className="crumb go-to go-to-session" onClick={onGo}>
                  <NameIn id={run.task} className="label" text={`Session: ${task}`} />
                  <ArrowUpRight size={14} aria-hidden />
                </button>
                <CrumbSeparator />
                <button type="button" className="crumb go-to go-to-commit" onClick={onCommit}>
                  <span className="label">Commit: {run.commit.sha.slice(0, 7)}</span>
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
