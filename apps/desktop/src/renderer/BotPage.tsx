import { Tabs } from "radix-ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { newSettings } from "../shared/chatSettings";
import type { Bot, Effort, PrReview } from "../shared/types";
import { api } from "./api";
import { ago } from "./time";
import { reviewsOf, VerdictIcon } from "./BoardReviewers";
import { botOf } from "./BoardSections";
import { BotSetup } from "./BotSetup";
import { botPage, type BotTab } from "./botActions";
import { botDraftKey, startBotSession } from "./boxTasks";
import { TabItem } from "./ChatTabs";
import { Composer } from "./Composer";
import { setDraft, useDraftOf } from "./composerDrafts";
import { Find } from "./find/FindBar";
import { Kept, KeptPlace, KeptViews, useDrawn, useKept } from "./kept";
import { ModelPicker } from "./ModelPicker";
import { PermissionPicker } from "./PermissionPicker";
import { usePageRows } from "./PersonPage";
import { changeBot, useAiSettings } from "./queries";
import { SessionList } from "./SessionRows";
import type { Shell, View } from "./shell";
import type { ShellActions } from "./shellActions";
import { BotIcon } from "./stateIcons";
import { useTabScrollbar } from "./tabScrollbar";
import { BotAvatar } from "./ui/Avatar";
import { EmptyState } from "./ui/EmptyState";
import { report } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";

/**
 * A bot's page (docs/design.md, A bot): its crumbs › its face and name, and Run now; under it two tabs. Sessions, as a
 * person's page has theirs, over a box that sends it a message; Setup, what it does and what triggers it. A PR reviewer's has
 * its Reviews in place of sessions, and nothing to run here.
 */
function BotPage({ shell, actions, view, crumb }: { shell: Shell; actions: ShellActions; view: Extract<View, { kind: "bot" }>; crumb: ReactNode }) {
  const { state } = shell;
  const tabs = useDrawn(view.tab);
  const bot = state.bots.find((b) => b.id === view.botId);
  if (!bot) return null;
  const work = bot.reviewer ? <Reviews reviews={reviewsOf(state.prReviews, bot)} /> : <Sessions bot={bot} shell={shell} actions={actions} />;
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        {bot.reviewer ? <BotIcon size={14} className="bot-icon" aria-hidden /> : <BotAvatar id={bot.id} />}
        <NameIn id={bot.id} className="bar-title" text={bot.name} />
        {!bot.reviewer && (
          <span className="task-facts">
            <button type="button" className="button small" disabled={!bot.instructions} onClick={() => actions.runBot(bot)}>
              Run now
            </button>
          </span>
        )}
      </header>
      <header className="bar main-header">
        <BotTabs first={bot.reviewer ? "Reviews" : "Sessions"} tab={view.tab} onPick={(tab) => shell.setView(botPage(bot, tab))} />
      </header>
      <Find id={`bot:${bot.id}:${view.tab}`} region="main" />
      {/* Each tab kept as it was left while the other's shown: where it's scrolled, what's half typed. */}
      <Kept ids={tabs} shown={view.tab} view={(tab) => (tab === "sessions" ? work : <BotSetup key={bot.id} bot={bot} pickers={<BotPickers bot={bot} onOpenSettings={actions.openApiKeys} />} />)} />
    </div>
  );
}

/** Its sessions, newest first, over the box that sends it a message: as a schedule's does, that starts a session. */
function Sessions({ bot, shell, actions }: { bot: Bot; shell: Shell; actions: ShellActions }) {
  const { state } = shell;
  const projects = useMemo(() => state.projects.filter((p) => p.id === bot.projectId), [state.projects, bot.projectId]);
  const { board, rows, statuses } = usePageRows(state, projects);
  const own = rows.filter((r) => botOf(board, r)?.id === bot.id);
  return (
    <div className="bot-sessions">
      <SessionList state={board} projects={projects} statuses={statuses} actions={actions} from="page" rows={own} empty={<EmptyState>No sessions yet</EmptyState>} />
      <MessageBox bot={bot} shell={shell} onOpenSettings={actions.openApiKeys} />
    </div>
  );
}

function MessageBox({ bot, shell, onOpenSettings }: { bot: Bot; shell: Shell; onOpenSettings: () => void }) {
  const key = botDraftKey(bot);
  const { text, files } = useDraftOf(key);
  const [error, setError] = useState<string | null>(null);
  const send = async (typed: string) => {
    setDraft(key, { text: "", files: [] });
    startBotSession(shell, bot, { text: typed, files });
  };
  return (
    <div className="new-chat">
      <div className="new-chat-box">
        <Composer
          draftId={key}
          placeholder={`Message ${bot.name}`}
          autoFocus={false}
          busy={false}
          error={error}
          onClearError={() => setError(null)}
          text={text}
          onTextChange={(typed) => setDraft(key, { text: typed })}
          files={files}
          onRemoveFile={(file) => setDraft(key, { files: files.filter((f) => f !== file) })}
          onAttach={(added) => setDraft(key, { files: [...files, ...added] })}
          onError={setError}
          trailing={<div className="composer-settings"><BotPickers bot={bot} onOpenSettings={onOpenSettings} /></div>}
          onSubmit={send}
        />
      </div>
    </div>
  );
}

/** Its model (with that model's effort and fast mode) and Permissions, as every box has them: the bot's own, for each session it starts. */
function BotPickers({ bot, onOpenSettings }: { bot: Bot; onOpenSettings: () => void }) {
  const ai = useAiSettings();
  const own = bot.model ? bot : ai && newSettings(ai, "main");
  const model = own?.model;
  const tune = (tuning: { effort?: Effort | undefined; fast?: boolean | undefined }) => model && changeBot(bot.id, { model, ...(tuning.effort && { effort: tuning.effort }), ...(tuning.fast && { fast: true }) });
  const chat = { effort: own?.effort, fast: own?.fast === true, onEffort: (effort: Effort) => tune({ effort, fast: own?.fast }), onFast: (fast: boolean) => tune({ effort: own?.effort, fast }) };
  return (
    <>
      <ModelPicker value={model} chat={chat} onChange={(picked) => changeBot(bot.id, { model: picked })} onOpenSettings={onOpenSettings} />
      {!bot.reviewer && <PermissionPicker value={bot.autoApprove} onChange={(autoApprove) => changeBot(bot.id, { autoApprove })} />}
    </>
  );
}

/** A PR reviewer's reviews, newest first: each its verdict, its pull request, what it found and when; clicked, the pull request on GitHub. */
function Reviews({ reviews }: { reviews: PrReview[] }) {
  if (reviews.length === 0) return <EmptyState>No reviews yet</EmptyState>;
  return (
    <div className="kanban-scroll">
      <div className="kanban-tasks session-list">
        {reviews.map((r) => (
          <button key={r.id} type="button" className="list-item review-row" onClick={() => void api.openExternal(r.url).catch(report)}>
            <VerdictIcon state={r.state} />
            <span className="label">{r.title}</span>
            <span className="review-number">#{r.number}</span>
            {r.summary && <span className="list-detail">{r.summary}</span>}
            <span className="list-time">{ago(r.at, true)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Its tabs, as a task's are (MainTabs): its sessions (or reviews), then Setup. */
function BotTabs({ first, tab, onPick }: { first: string; tab: BotTab; onPick: (tab: BotTab) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const scrollbar = useTabScrollbar(list);
  const tabs: { value: BotTab; label: string }[] = [{ value: "sessions", label: first }, { value: "setup", label: "Setup" }];
  // Picked from the keyboard (a click picks it as it's clicked: TabItem).
  const picked = (value: string) => {
    const to = tabs.find((t) => t.value === value);
    if (to) onPick(to.value);
  };
  return (
    <Tabs.Root className="main-tabs" value={tab} activationMode="manual" onValueChange={picked}>
      <Tabs.List ref={list} className="main-tab-list" aria-label={`The bot’s ${first.toLowerCase()}, or its setup`} {...scrollbar.events}>
        {tabs.map(({ value, label }) => (
          <TabItem key={value} value={value} label={label} selected={value === tab} onPick={() => onPick(value)} />
        ))}
      </Tabs.List>
      {scrollbar.bar}
    </Tabs.Root>
  );
}

/** How many bots' pages stay drawn once shown: shown again, one is put back as it was left. */
const KEPT_BOTS = 4;

/** Bots' pages shown last, each kept as it was left (docs/design.md, As it was left). The one shown goes in the page, in its board's place. */
export function KeptBots({ shell, actions, crumb }: { shell: Shell; actions: ShellActions; crumb: ReactNode }) {
  const { view, state } = shell;
  const shown = view.kind === "bot" ? view.botId : undefined;
  const { kept, boxes } = useKept(shown, (id) => state.bots.some((b) => b.id === id), KEPT_BOTS);
  const page = (id: string) => (view.kind === "bot" && view.botId === id ? <BotPage shell={shell} actions={actions} view={view} crumb={crumb} /> : undefined);
  return (
    <>
      {shown && <KeptPlace box={boxes.get(shown) ?? null} />}
      <KeptViews kept={kept} boxes={boxes} shown={shown} view={page} />
    </>
  );
}
