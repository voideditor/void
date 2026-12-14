import { Tabs } from "radix-ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { titled } from "../shared/instructions";
import type { AppState, RepoReviewer, ReviewRun, Thread } from "../shared/types";
import { api } from "./api";
import { TabItem } from "./ChatTabs";
import { updateState } from "./queries";
import { runEntry, RunningItem, RunningList, type Folds } from "./RunningTab";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { openFile, type RunningPick } from "./sideTabs";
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
 * Running tab lists them, each opening its page in the tab's place.
 */
export function BotPage({ shell, view, crumb, back }: { shell: Shell; view: Extract<View, { kind: "bot" }>; crumb: ReactNode; back: ReactNode }) {
  const bot = shell.state.repoReviewers.find((r) => r.id === view.botId);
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
      {view.tab === "runs" ? (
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
      )}
    </div>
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
        <span className="main-header-space" />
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
 * The tasks a bot reviewed as the Running tab lists them (RunningList): Running now, then Past, a card each with its task's
 * title where its bot's name is (each is this bot's); clicked, its page in the tab's place, under Back and Runs › its task
 * (RunningItem), a file it names opening beside its task's chat. None yet: Empty.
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
  const [pick, setPick] = useState<RunningPick>(null);
  const picked = pick && runs.find(({ run }) => run.id === pick.id);
  if (pick && picked) {
    const { run, chat } = picked;
    return <RunningItem crumb="Runs" pick={pick} entry={entries.find((e) => e.key === `run:${run.id}`)} cwd={run.task} onBack={() => setPick(null)} onOpenFile={(file, line) => chat && onOpenFile(chat.id, file, line)} />;
  }
  return <RunningList empty="No runs yet" entries={entries} folds={folds} onFold={setFolds} onPick={setPick} />;
}
