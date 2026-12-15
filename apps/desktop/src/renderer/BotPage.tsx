import { ScrollText, X } from "lucide-react";
import { Tabs } from "radix-ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { titled } from "../shared/instructions";
import type { AppState, RepoReviewer, ReviewRun, Thread } from "../shared/types";
import { api } from "./api";
import { TabItem } from "./ChatTabs";
import { Kept, KeptPlace, KeptViews, useDrawn, useKept } from "./kept";
import { updateState } from "./queries";
import { ReviewRunView } from "./ReviewRunView";
import { runEntry, RunningList, type Folds } from "./RunningTab";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { openFile } from "./sideTabs";
import { useTabScrollbar } from "./tabScrollbar";
import { chatsIn, folderName } from "./target";
import { BotIcon, botColor } from "./ui/BotIcon";
import { MarkdownDoc } from "./ui/MarkdownDoc";

const TABS: { value: BotTab; label: string; icon?: ReactNode }[] = [
  { value: "instructions", label: "Instructions" },
  { value: "runs", label: "Runs" },
];

/**
 * A bot's page (docs/design.md, A bot), as a task's is: its project › its name; under it, Back (to the board it was opened
 * from) and its tabs: Instructions, what it checks, a document to change in place; Runs, the tasks it reviewed, as the
 * Background tab lists them, one clicked opening its Transcript beside them.
 */
export function BotPage({ shell, view, crumb, back }: { shell: Shell; view: Extract<View, { kind: "bot" }>; crumb: ReactNode; back: ReactNode }) {
  const bot = shell.state.repoReviewers.find((r) => r.id === view.botId);
  const tabs = useDrawn(view.tab);
  if (!bot) return null;
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        <BotIcon color={botColor(bot.id, shell.state.repoReviewers)} />
        <span className="bar-title">{bot.name}</span>
      </header>
      <header className="bar main-header">
        {back}
        <BotTabs tab={view.tab} onPick={(tab) => shell.setView(botPage(bot, tab))} />
      </header>
      {/* Each tab kept as it was left while the other's shown: its runs folded and the one open beside them, where each is scrolled, its instructions being changed. */}
      <Kept
        ids={tabs}
        shown={view.tab}
        view={(tab) =>
          tab === "runs" ? (
            <Runs
              state={shell.state}
              bot={bot}
              onOpenFile={(threadId, file, line) => {
                shell.openFrom({ kind: "thread", threadId });
                shell.openBeside((p) => openFile(p, file, line), threadId);
              }}
            />
          ) : (
            <div className="messages">
              <div className="messages-inner">
                <MarkdownDoc key={bot.id} text={titled(bot.instructions)} label="Instructions" onSave={(text) => void updateState(() => api.setRepoReviewerInstructions(bot.id, text))} />
              </div>
            </div>
          )
        }
      />
    </div>
  );
}

/** How many bots' pages stay drawn once shown: shown again, one is put back as it was left. */
const KEPT_BOTS = 4;

/**
 * Bots' pages shown last, each kept as it was left (docs/design.md, As it was left): its tab, its runs folded and the one
 * open beside them, where each is scrolled, its instructions being changed. The one shown goes in the page, in its board's
 * place.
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

/**
 * The tasks a bot reviewed as the Background tab lists them (RunningList): Running now, then Past, a card each with its task's
 * title where its bot's name is (each is this bot's). One clicked opens its Transcript beside the list, as the side column is
 * beside a chat (its tab, its ×, the split's handle): what the Background tab shows of it (A run), the list staying, its card
 * picked out; a file it names opening beside its task's chat. None yet: Empty.
 */
function Runs({ state, bot, onOpenFile }: { state: AppState; bot: RepoReviewer; onOpenFile: (threadId: string, file: string, line: number | null) => void }) {
  const runs = useMemo(() => runsOf(state.reviewRuns, state.threads, bot.id), [state.reviewRuns, state.threads, bot.id]);
  // Its robot's in the page's title, not again before each run's.
  const entries = useMemo(() => runs.map(({ run, title }) => {
    const { bot: _, ...entry } = runEntry(run, state.repoReviewers);
    return { ...entry, title };
  }), [runs, state.repoReviewers]);
  // Past open at first: a bot's runs are mostly done, and they're what its page is for.
  const [folds, setFolds] = useState<Folds>({ now: true, past: true });
  const [open, setOpen] = useState<string | null>(null);
  const picked = open === null ? undefined : runs.find(({ run }) => run.id === open);
  return (
    <Group orientation="horizontal" className="main-split">
      <Panel id="runs" minSize="360px" className="main-pane">
        <RunningList empty="No runs yet" entries={entries} folds={folds} picked={picked && `run:${picked.run.id}`} onFold={setFolds} onPick={(pick) => setOpen(pick.id)} />
      </Panel>
      {picked && (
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
                    <button type="button" className="side-tab-close" aria-label="Close Transcript" onClick={() => setOpen(null)}>
                      <X size={12} />
                    </button>
                  </div>
                </div>
              </div>
              <div className="side-body">
                <ReviewRunView key={picked.run.id} id={picked.run.id} cwd={picked.run.task} onOpenFile={(file, line) => picked.chat && onOpenFile(picked.chat.id, file, line)} />
              </div>
            </section>
          </Panel>
        </>
      )}
    </Group>
  );
}
