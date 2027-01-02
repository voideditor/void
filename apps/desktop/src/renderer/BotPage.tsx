import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, GitPullRequest, Trash2 } from "lucide-react";
import { Tabs } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Panel, Separator } from "react-resizable-panels";
import { asTyped } from "../shared/instructions";
import { isError, reviewSaid } from "../shared/reviewRuns";
import { isSessionRoot } from "../shared/sessions";
import type { RepoReviewer, Review, ReviewRun } from "../shared/types";
import { api } from "./api";
import { useConfirm } from "./ConfirmDialog";
import { BotModel, BotTrigger, RunBot } from "./BotModel";
import { ReviewOnboard, writeInstructions } from "./ReviewOnboard";
import { TabItem } from "./ChatTabs";
import { Find } from "./find/FindBar";
import { Kept, KeptPlace, KeptViews, useDrawn, useKept, useShown } from "./kept";
import { revealRow } from "./moved";
import { useOwnEscape } from "./NameInput";
import { updateState } from "./queries";
import { PullRequestView } from "./PullRequestView";
import { runEntry, RunningList, type Folds } from "./RunningTab";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { renameReview } from "./shellActions";
import { IconAction } from "./settings/ProjectSettings";
import { openRunning, type PrPart } from "./sideTabs";
import { useTabScrollbar } from "./tabScrollbar";
import { chatsIn } from "./target";
import { BotIcon, botColor } from "./ui/BotIcon";
import { report, showError } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";
import { Split } from "./ui/Split";
import { TabClose } from "./ui/TabClose";
import { EmptyState } from "./ui/EmptyState";
import "./reviews.css";

/**
 * Instructions first (the user's call, Dec 23: "instructions should come before runs tab"; Dec 22's was the other way), then
 * Learnings, then Runs (Dec 26: "learnings tab should go left of runs too"). It opens on its Instructions (Dec 31: "it should take you
 * to instructions as the first thing"), then on whichever was shown last; Jump to PR bot, on its Runs.
 */
const TABS: { value: BotTab; label: string; icon?: ReactNode }[] = [
  { value: "instructions", label: "Instructions" },
  { value: "learnings", label: "Learnings" },
  { value: "runs", label: "Runs" },
];

type BotView = Extract<View, { kind: "bot" }>;

/** Each tab's page (`tab`, a kept one's: BotTab): Runs, the pull requests it reviewed; Learnings, what it's learned; Instructions, what it checks. */
function TabPage({ tab, bot, view, shell, runs, picked, onPick }: { tab: string; view: BotView; bot: RepoReviewer; shell: Shell; runs: ReviewRun[]; picked: string | undefined; onPick: (run: string | null) => void }) {
  if (tab === "runs") return <Runs runs={runs} view={view} bots={shell.state.repoReviewers} picked={picked} onPick={onPick} />;
  if (tab === "learnings") return <Learnings bot={bot} />;
  return <Instructions key={bot.id} bot={bot} shell={shell} onOpenSettings={() => shell.settingsAt({ to: "add-provider" })} />;
}

/**
 * A PR bot's page (docs/design.md, PR bots), as a task's is: its crumbs › its name, Run at its right; under it, its tabs. A run clicked opens its
 * pull request in a column at the page's right (the user's call, Dec 26: "the runs tab should appear like before, but link to a pr page"), as a task's side column is beside
 * its chat: under the title bar, its tab level with the page's, the split's handle between; it stays as the tabs change, as that
 * column does, till its × closes it, and as the page is left and come back to (KeptBots keeps it).
 */
export function BotPage({ shell, view, crumb }: { shell: Shell; view: BotView; crumb: ReactNode }) {
  const { state } = shell;
  const runs = useMemo(() => state.reviewRuns.filter((r) => r.reviewerId === view.botId && r.pr).reverse(), [state.reviewRuns, view.botId]);
  const tabs = useDrawn(view.tab);
  // The run whose pull request is open at its right.
  const [open, setOpen] = useState<string | null>(null);
  const bot = state.repoReviewers.find((r) => r.id === view.botId);
  if (!bot) return null;
  const picked = open === null ? undefined : runs.find((run) => run.id === open);
  const session = picked?.task ? chatsIn(state.threads, picked.task).find(isSessionRoot) : undefined;
  /** Its session's page (⌘← comes back here), its column's Background tab on the run's row, which flashes (as a moved row does). */
  const jumpTo = (threadId: string, run: string) => {
    shell.setView({ kind: "thread", threadId });
    shell.showBeside((panes) => openRunning(panes, { kind: "reveal", id: run }), threadId);
    revealRow(`[data-pane="side"] .running-row[data-running="run:${CSS.escape(run)}"]`);
  };
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        <BotIcon color={botColor(bot.id, state.repoReviewers)} />
        {/* Its name swapped in place as it changes, as a session's (the model's, for one made with none: NameIn). */}
        <NameIn id={bot.id} className="bar-title" text={bot.name} />
        <span className="bot-tools"><RunBot bot={bot} onRun={() => shell.setView(botPage(bot, "runs"))} onWrite={() => writeInstructions(bot, shell)} /></span>
      </header>
      <Split orientation="horizontal" className="main-split">
        <Panel id="bot" minSize="360px" className="main-pane bot-main">
          <header className="bar main-header">
            <BotTabs tab={view.tab} onPick={(tab) => shell.setView(botPage(bot, tab))} />
          </header>
          <Find id={`bot:${bot.id}:${view.tab}`} region="main" />
          {/* Each tab kept as it was left while the other's shown: its runs folded, where each is scrolled, its instructions being changed. */}
          <Kept ids={tabs} shown={view.tab} view={(tab) => <TabPage tab={tab} view={view} bot={bot} shell={shell} runs={runs} picked={picked?.id} onPick={setOpen} />} />
        </Panel>
        {picked?.pr && (
          <PullRequest
            key={picked.pr.url}
            url={picked.pr.url}
            number={picked.pr.number}
            projectId={bot.projectId}
            onJump={session && (() => jumpTo(session.id, picked.id))}
            onClose={() => setOpen(null)}
          />
        )}
      </Split>
    </div>
  );
}

/** What its instructions say while they're empty (the user's call, Dec 17). */
const PLACEHOLDER = "Check each pull request for…";

/** How long typing rests before what's typed in its instructions is saved (as it is when the box is left). */
const SAVE_AFTER = 500;

/**
 * What it checks (docs/design.md, A PR bot), as a document, Linear's issue's way (the user's call, Dec 19, version C of the bot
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
        <BotTrigger bot={bot} />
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
 * pull request is open at its right, where each is scrolled, its instructions being changed. The one shown goes in the page,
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
      <Tabs.List ref={list} className="main-tab-list" aria-label="The PR bot's instructions, learnings and runs" {...scrollbar.events}>
        {TABS.map(({ value, label, icon }) => (
          <TabItem key={value} value={value} label={label} icon={icon} selected={value === tab} onPick={() => onPick(value)} />
        ))}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

const VERDICT_WORD: Record<Review["state"], string> = { running: "Reviewing", passed: "Passed", warned: "Warning", failed: "Failed", canceled: "Canceled", none: "No verdict" };

/**
 * What a review found, on its row after its verdict's word, where it gave one (a warning's, what deserves a look); a pass's nothing (the
 * user's call, Dec 18: "just say Passed"); or why it gave none.
 */
const findingOf = (review: Review) => {
  const said = reviewSaid(review);
  return review.state !== "passed" && said ? { verdict: review.state, text: said } : null;
};

/** What a row says after how it came out: what it found; or that it couldn't comment, as nobody on the pull request saw any of it then. */
function saidOf({ review, comment }: ReviewRun) {
  if (comment && "failed" in comment) return { verdict: "failed" as const, text: `Couldn’t comment: ${comment.failed}` };
  return findingOf(review);
}

/**
 * The pull requests a bot reviewed (RunningList, by their own group), each under its title and number, no count (the user's call,
 * Dec 31: "there shouldn't be a count"), its rows this bot's reviews of its commits, each the row that review has in its session's
 * Background tab (runEntry, drawn by the one Row: the user's call, Dec 22, "make sure those two places are synced"), its words in
 * this order (Dec 31): its bot's robot and name, "just so it's clear"; its verdict's icon right before its word, "because it
 * literally represents what the verdict is"; what it found; and at its right whose computer ran it (a teammate's), which commit,
 * its tooltip saying so, and when. The one whose pull request is open picked out; one clicked, that opens (BotPage). None yet: Empty.
 */
function Runs({ runs, view, bots, picked, onPick }: { runs: ReviewRun[]; view: BotView; bots: RepoReviewer[]; picked: string | undefined; onPick: (id: string) => void }) {
  const entries = useMemo(() => runs.map((run) => {
    const found = saidOf(run);
    const { read: _, meta: __, state, ...entry } = runEntry(run, bots);
    const verdict = { icon: state, word: isError(run.review) ? "Error" : VERDICT_WORD[run.review.state] };
    // Its bot's name as it is now, as the page's title says it (a run keeps the one it had then: one renamed since, or named by the model).
    const title = bots.find((b) => b.id === run.reviewerId)?.name ?? entry.title;
    return { ...entry, title, state: null, verdict, ...(found && { result: found }), commit: { sha: run.commit.sha.slice(0, 7), by: run.by }, group: { id: run.pr?.url ?? "", label: run.pr?.title ?? "", number: `#${run.pr?.number}` } };
  }), [runs, bots]);
  const [folds, setFolds] = useState<Folds>({});
  // One jumped to shows, its group folded or not: once for each jump, so it folds again after.
  const [revealed, setRevealed] = useState<BotView | null>(null);
  if (view.reveal && view !== revealed) {
    setRevealed(view);
    setFolds({ ...folds, [runs.find((r) => r.id === view.reveal)?.pr?.url ?? ""]: true });
  }
  return <RunningList by="own" entries={entries} folds={folds} picked={picked && `run:${picked}`} onFold={setFolds} onPick={(pick) => onPick(pick.id)} />;
}

const learningsQuery = (id: string) => queryOptions({ queryKey: ["bot-learnings", id], queryFn: () => api.botLearnings(id), staleTime: 0 });

/** What it's learned (docs/design.md, PR bots): its own memories, which it writes as it reviews, each there to read and to delete. */
function Learnings({ bot }: { bot: RepoReviewer }) {
  const client = useQueryClient();
  const query = learningsQuery(bot.id);
  const { data, error } = useQuery(query);
  const confirm = useConfirm();
  // Asked first: it can't be undone, and a team's is gone for everyone.
  const remove = async (id: string) => {
    if (!(await confirm({ title: "Delete this learning?", description: bot.teamId ? "This deletes it for the whole team. It can’t be undone." : "It can’t be undone.", action: "Delete", danger: true }))) return;
    client.setQueryData(query.queryKey, await api.deleteBotLearning(bot.id, id));
  };
  if (error) return <div className="bot-learnings"><EmptyState>Couldn’t read what it’s learned</EmptyState></div>;
  if (!data) return <div className="bot-learnings" />;
  if (data.length === 0) return <div className="bot-learnings"><EmptyState>Nothing learned yet</EmptyState></div>;
  return (
    <div className="bot-learnings-page">
      <ul className="bot-learnings-list settings-card">
        {data.map((learning) => (
          <li key={learning.id} className="setting">
            <span className="bot-learning">{learning.content}</span>
            <IconAction label="Delete" onClick={() => void remove(learning.id).catch((err: unknown) => showError("Couldn’t delete that", err))}><Trash2 size={14} /></IconAction>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * A run's pull request, in the column at the page's right as a task's side column is (its tab, its ×, the split's handle): much as
 * GitHub shows it, the bot's comment with the rest (PullRequestView). Atop it one link, Jump to session (the user's call, Dec 22:
 * "just write 'Jump to session'"), `ArrowUpRight` after it: the session that opened it; none for one that's gone, or a teammate's.
 */
function PullRequest({ url, number, projectId, onJump, onClose }: { url: string; number: number; projectId: string; onJump: (() => void) | undefined; onClose: () => void }) {
  const [part, setPart] = useState<PrPart>("conversation");
  return (
    <>
      <Separator className="split-handle" />
      <Panel id="pull-request" defaultSize="50%" minSize="320px">
        <section className="pane side bot-transcript" aria-label="Pull request" data-pane="side">
          <div className="bar side-tabs">
            <div className="side-tab-list">
              <div className="side-tab selected">
                <span className="side-tab-main">
                  <GitPullRequest size={13} />
                  <span className="label">#{number}</span>
                </span>
                <TabClose kind="side" label={`#${number}`} onClose={onClose} />
              </div>
            </div>
          </div>
          <div className="side-body">
            {onJump && (
              <div className="bar sub-bar">
                <button type="button" className="crumb go-to" onClick={onJump}>
                  <span className="label">Jump to session</span>
                  <ArrowUpRight size={14} aria-hidden />
                </button>
              </div>
            )}
            <PullRequestView url={url} part={part} projectId={projectId} onChoose={() => {}} onPart={setPart} />
            <Find id={`pull-request:${url}`} region="side" />
          </div>
        </section>
      </Panel>
    </>
  );
}
