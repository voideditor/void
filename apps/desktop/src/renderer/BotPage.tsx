import { ArrowUpRight, ScrollText, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { asTyped } from "../shared/instructions";
import type { RepoReviewer, ReviewRun, Thread } from "../shared/types";
import { api } from "./api";
import { TabItem } from "./ChatTabs";
import { Kept, KeptPlace, KeptViews, useDrawn, useKept } from "./kept";
import { Markdown } from "./Markdown";
import { updateState } from "./queries";
import { ReviewRunView } from "./ReviewRunView";
import { runEntry, RunningList, type Folds } from "./RunningTab";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { openFile, openRunning, type Panes } from "./sideTabs";
import { useTabScrollbar } from "./tabScrollbar";
import { chatsIn, folderName } from "./target";
import { BotIcon, botColor } from "./ui/BotIcon";
import { NameIn } from "./ui/NameIn";
import { EditingContext, UserBubble, type Editing } from "./UserBubble";

const TABS: { value: BotTab; label: string; icon?: ReactNode }[] = [
  { value: "instructions", label: "Instructions" },
  { value: "runs", label: "Runs" },
];

/**
 * A bot's page (docs/design.md, A bot), as a task's is: its project › its name; under it, Back (to the board it was opened
 * from) and its tabs: Instructions, what it checks, as a chat; Runs, the tasks it reviewed, as the Running tab lists
 * them. One clicked opens its Transcript in a column at the page's right, as a task's side column is
 * beside its chat: under the title bar, its tab level with the page's, the split's handle between; it stays as the tabs
 * change, as that column does, till its × closes it, and as the page is left and come back to (KeptBots keeps it).
 */
export function BotPage({ shell, view, crumb, back }: { shell: Shell; view: Extract<View, { kind: "bot" }>; crumb: ReactNode; back: ReactNode }) {
  const { state } = shell;
  const runs = useMemo(() => runsOf(state.reviewRuns, state.threads, view.botId), [state.reviewRuns, state.threads, view.botId]);
  const tabs = useDrawn(view.tab);
  // The run whose Transcript is open at its right.
  const [open, setOpen] = useState<string | null>(null);
  const bot = state.repoReviewers.find((r) => r.id === view.botId);
  if (!bot) return null;
  const picked = open === null ? undefined : runs.find(({ run }) => run.id === open);
  // Its task's page (Back comes back here), with this beside its chat, in its column.
  const besideTask = (threadId: string, change: (panes: Panes) => Panes) => {
    shell.openFrom({ kind: "thread", threadId });
    shell.openBeside(change, threadId);
  };
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        <BotIcon color={botColor(bot.id, state.repoReviewers)} />
        <span className="bar-title">{bot.name}</span>
      </header>
      <Group orientation="horizontal" className="main-split">
        <Panel id="bot" minSize="360px" className="main-pane bot-main">
          <header className="bar main-header">
            {back}
            <BotTabs tab={view.tab} onPick={(tab) => shell.setView(botPage(bot, tab))} />
          </header>
          {/* Each tab kept as it was left while the other's shown: its runs folded, where each is scrolled, its instructions being changed. */}
          <Kept
            ids={tabs}
            shown={view.tab}
            view={(tab) =>
              tab === "runs" ? (
                <Runs runs={runs} bots={state.repoReviewers} picked={picked?.run.id} onPick={setOpen} />
              ) : (
                <div className="messages">
                  <div className="messages-inner">
                    <Instructions key={bot.id} bot={bot} />
                  </div>
                </div>
              )
            }
          />
        </Panel>
        {picked && (
          <Transcript
            run={picked.run}
            task={picked.chat ? picked.title : null}
            onGo={() => picked.chat && besideTask(picked.chat.id, (p) => openRunning(p, { kind: "run", id: picked.run.id }))}
            onClose={() => setOpen(null)}
            onOpenFile={(file, line) => picked.chat && besideTask(picked.chat.id, (p) => openFile(p, file, line))}
          />
        )}
      </Group>
    </div>
  );
}

/**
 * What it checks, as a chat: its words as the user's message, edited in place and saved (Editing a message); under it, what
 * becomes of them, as a reply's words.
 */
function Instructions({ bot }: { bot: RepoReviewer }) {
  const editing = useMemo<Editing>(() => ({
    can: () => true,
    send: async (_, text) => {
      await updateState(() => api.setRepoReviewerInstructions(bot.id, text));
      return true;
    },
    undoable: null,
    undo: async () => {},
    action: "Save",
    files: false,
  }), [bot.id]);
  return (
    <EditingContext.Provider value={editing}>
      <UserBubble id={bot.id} title={null} text={asTyped(bot.instructions)} />
      <div className="reply">
        <Markdown text="The Swarm Manager can ask this reviewer to run tests and check your changes. You’ll see its findings in Runs." />
      </div>
    </EditingContext.Provider>
  );
}

/** How many bots' pages stay drawn once shown: shown again, one is put back as it was left. */
const KEPT_BOTS = 4;

/**
 * Bots' pages shown last, each kept as it was left (docs/design.md, As it was left): its tab, its runs folded, the run whose
 * Transcript is open at its right, where each is scrolled, its instructions being changed. The one shown goes in the page,
 * in its board's place.
 */
export function KeptBots({ shell, crumb, back }: { shell: Shell; crumb: ReactNode; back: ReactNode }) {
  const { view, state } = shell;
  const shown = view.kind === "bot" ? view.botId : undefined;
  const { kept, boxes } = useKept(shown, (id) => state.repoReviewers.some((r) => r.id === id), KEPT_BOTS);
  const page = (id: string) => (view.kind === "bot" && view.botId === id ? <BotPage shell={shell} view={view} crumb={crumb} back={back} /> : undefined);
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
 * A bot's runs, newest first, each with its task: its own chat (its first with no role: its Swarm Manager), looked for once
 * a task, and its title; with none, its worktree's name.
 */
function runsOf(reviewRuns: ReviewRun[], threads: Thread[], botId: string) {
  const chats = new Map<string, Thread | undefined>();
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

/**
 * The tasks a bot reviewed as the Running tab lists them (RunningList): Running now, then Past, a card each with its task's
 * title where its bot's name is (each is this bot's), the one whose Transcript is open picked out; one clicked, its
 * Transcript open (BotPage). None yet: Empty.
 */
function Runs({ runs, bots, picked, onPick }: { runs: BotRun[]; bots: RepoReviewer[]; picked: string | undefined; onPick: (id: string) => void }) {
  // Its robot's in the page's title, not again before each run's.
  const entries = useMemo(() => runs.map(({ run, title }) => {
    const { bot: _, ...entry } = runEntry(run, bots);
    return { ...entry, title };
  }), [runs, bots]);
  // Past open at first: a bot's runs are mostly done, and they're what its page is for.
  const [folds, setFolds] = useState<Folds>({ now: true, past: true });
  return <RunningList empty="No runs yet" entries={entries} folds={folds} picked={picked && `run:${picked}`} onFold={setFolds} onPick={(pick) => onPick(pick.id)} />;
}

/**
 * A run's Transcript, in the column at the page's right as a task's side column is (its tab, its ×, the split's handle). Atop
 * it, as atop a run's page in a task's Running tab, a bar: Go to its task (`task`, its title; none for a task that's gone),
 * `ArrowUpRight` after it, its page with the run open in its column's Running tab. Then what that tab shows of it (A run).
 */
function Transcript({ run, task, onGo, onClose, onOpenFile }: { run: ReviewRun; task: string | null; onGo: () => void; onClose: () => void; onOpenFile: (file: string, line: number | null) => void }) {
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
                <button type="button" className="side-tab-close" aria-label="Close Transcript" onClick={onClose}>
                  <X size={12} />
                </button>
              </div>
            </div>
          </div>
          <div className="side-body">
            {task !== null && (
              <div className="bar sub-bar">
                <button type="button" className="crumb go-to" onClick={onGo}>
                  <NameIn id={run.task} className="label" text={`Go to ${task}`} />
                  <ArrowUpRight size={14} />
                </button>
              </div>
            )}
            <ReviewRunView key={run.id} id={run.id} cwd={run.task} onOpenFile={onOpenFile} />
          </div>
        </section>
      </Panel>
    </>
  );
}
