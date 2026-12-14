import { History } from "lucide-react";
import { Tabs } from "radix-ui";
import { useMemo, useRef, type ReactNode } from "react";
import { titled } from "../shared/instructions";
import type { AppState, RepoReviewer, ReviewRun, Thread } from "../shared/types";
import { api } from "./api";
import { TabItem } from "./ChatTabs";
import { readRun, RunLine } from "./PastReviews";
import { updateState } from "./queries";
import { botPage, type BotTab, type Shell, type View } from "./shell";
import { openRunning } from "./sideTabs";
import { useTabScrollbar } from "./tabScrollbar";
import { chatsIn, folderName } from "./target";
import { BotIcon, botColor } from "./ui/BotIcon";
import { EmptyState } from "./ui/EmptyState";
import { MarkdownDoc } from "./ui/MarkdownDoc";

const TABS: { value: BotTab; label: string; icon?: ReactNode }[] = [
  { value: "instructions", label: "Instructions" },
  { value: "runs", label: "Runs", icon: <History size={14} className="tab-icon" aria-hidden /> },
];

/**
 * A bot's page (docs/design.md, A bot), as a task's is: its project › its name; under it, Back (to the board it was opened
 * from) and its tabs: Instructions, what it checks, a document to change in place; Runs, the tasks it reviewed, each
 * opening its task's Past Reviews on that run.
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
          onOpen={(threadId, run) => {
            shell.openFrom({ kind: "thread", threadId, reviews: true });
            shell.openBeside((p) => openRunning(p, { kind: "run", id: run }), threadId);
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
 * The tasks a bot reviewed, newest first, each run a row as Past Reviews' (its task's title where its reviewer's name is);
 * clicked, its task's Past Reviews on it (its Back back here), its chat read as its row's pointed at, so it shows whole.
 * None yet: Empty.
 */
function Runs({ state, bot, onOpen }: { state: AppState; bot: RepoReviewer; onOpen: (threadId: string, run: string) => void }) {
  const runs = useMemo(() => runsOf(state.reviewRuns, state.threads, bot.id), [state.reviewRuns, state.threads, bot.id]);
  if (runs.length === 0) return <EmptyState>No runs yet</EmptyState>;
  return (
    <div className="messages">
      <div className="messages-inner bot-runs">
        {runs.map(({ run, chat, title }) => (
          <button key={run.id} type="button" className="list-item bot-run" data-run={run.id} disabled={!chat} onPointerEnter={() => readRun(run)} onFocus={() => readRun(run)} onClick={() => chat && onOpen(chat.id, run.id)}>
            <RunLine run={run} task={title} />
          </button>
        ))}
      </div>
    </div>
  );
}
