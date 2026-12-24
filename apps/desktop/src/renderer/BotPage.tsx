import { useMemo, useState, type ReactNode } from "react";
import { sessionOf } from "../shared/bots";
import type { AppState, Bot, ThreadInfo } from "../shared/types";
import { BotOnboard } from "./BotOnboard";
import { canRun } from "./botActions";
import { BotModel, FirstMessage } from "./BotSetup";
import { useOpenIn } from "./fileMenu";
import { Find } from "./find/FindBar";
import { KeptPlace, KeptViews, useKept } from "./kept";
import { boardState, rowsOf, useBoardStatuses, type MenuContext } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { EditableTitle } from "./PageTitle";
import { PermissionPicker } from "./PermissionPicker";
import { changeBot, renameThread, STATUS_EVERY } from "./queries";
import { menuOf, openRow, rowDetails } from "./rowMenus";
import { taskChats } from "./seen";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { TaskRow } from "./TaskRow";
import { Triggers } from "./Triggers";

type Page = { shell: Shell; actions: ShellActions; bot: Bot };

/** How many bots' pages stay drawn once shown: shown again, one is put back as it was left. */
const KEPT = 4;

/** Bots' pages shown last, each kept as it was left (docs/design.md, As it was left). The one shown goes in the page, in its board's place. */
export function KeptBots({ shell, actions, crumb }: Omit<Page, "bot"> & { crumb: ReactNode }) {
  const { view, state } = shell;
  const shown = view.kind === "bot" ? state.bots.find((b) => b.id === view.botId) : undefined;
  const { kept, boxes } = useKept(shown?.id, (id) => state.bots.some((b) => b.id === id), KEPT);
  return (
    <>
      {shown && <KeptPlace box={boxes.get(shown.id) ?? null} />}
      <KeptViews kept={kept} boxes={boxes} shown={shown?.id} view={(id) => (shown?.id === id ? <BotPage shell={shell} actions={actions} bot={shown} crumb={crumb} /> : undefined)} />
    </>
  );
}

/**
 * A bot's page (docs/design.md, A bot): its name (double-clicked, typed over), and Run now; what triggers it, then its session,
 * a row as on a person's page (the user's call, Dec 24: "bots shouldnt show their chat they should show the triggers and then
 * the session like sessions appear in the peoples' pages"). Till that starts, over them what it'll start with, its first
 * message, and at the page's foot its model, Permissions and Onboard me: from then on it's a session as any other, those its own.
 */
function BotPage({ shell, actions, bot, crumb }: Page & { crumb: ReactNode }) {
  const started = sessionOf(shell.state.threads, bot.id) !== undefined;
  return (
    <div className="bot-page" data-bot={bot.id}>
      <header className="bar page-title">
        {crumb}
        <EditableTitle id={bot.id} text={bot.name} label="Bot name" onRename={(name) => changeBot(bot.id, { name })} />
        <span className="task-facts">
          <RunNow bot={bot} ready={canRun(shell.state, bot)} onRun={actions.runBot} />
        </span>
      </header>
      <Find id={`bot:${bot.id}`} region="main" />
      <div className="kanban-scroll">
        <div className="kanban-tasks session-list">
          {!started && <FirstMessage bot={bot} />}
          <Triggers bot={bot} />
          <Session shell={shell} actions={actions} bot={bot} />
        </div>
        {!started && (
          <div className="bot-foot">
            <BotModel bot={bot} onOpenSettings={actions.openApiKeys} />
            <PermissionPicker value={bot.autoApprove} onChange={(autoApprove) => changeBot(bot.id, { autoApprove })} />
            <BotOnboard bot={bot} shell={shell} />
          </div>
        )}
      </div>
    </div>
  );
}

/** A run, asked for once at a time: its session's row says it's at work, from when it has it. */
function RunNow({ bot, ready, onRun }: { bot: Bot; ready: boolean; onRun: ShellActions["runBot"] }) {
  const [asked, setAsked] = useState(false);
  const run = () => {
    setAsked(true);
    void onRun(bot).finally(() => setAsked(false));
  };
  return (
    <button type="button" className="button small" disabled={!ready || asked} onClick={run}>
      Run now
    </button>
  );
}

/** Which of its session's tabs waits on your answer, when its own chat doesn't: where its orange dot leads. */
function waitingTab(state: AppState, own: ThreadInfo): string | undefined {
  const waits = (chat: ThreadInfo) => state.requests.some((r) => r.threadId === chat.id) || (!chat.archivedAt && chat.awaiting);
  return waits(own) ? undefined : taskChats(state, own).find(waits)?.id;
}

/** Its one session, the row a person's page would have it on, what it has started its tabs (the user's call, Dec 24: "you should maek it 1 session like this"); nothing till it has run. */
function Session({ shell: { state }, actions, bot }: Page) {
  const [renaming, setRenaming] = useState(false);
  const openIn = useOpenIn();
  const board = useMemo(() => boardState(state), [state]);
  const projects = useMemo(() => state.projects.filter((p) => p.id === bot.projectId), [state.projects, bot.projectId]);
  const { statuses, prs } = useBoardStatuses(board, projects, STATUS_EVERY);
  const own = sessionOf(state.threads, bot.id)?.id;
  const row = useMemo(() => rowsOf(board, "project", projects, { statuses, prs }).find((r) => r.key === own), [board, projects, statuses, prs, own]);
  if (row?.kind !== "local") return null;
  const context: MenuContext = { state: board, projects, statuses, actions, openIn, rename: () => setRenaming(true) };
  return (
    <section aria-label="Session">
      <h2 className="setup-head">Session</h2>
      <TaskRow
        key={row.key}
        row={row}
        menu={menuOf(row, context, "project")}
        renaming={renaming}
        selected={false}
        onRenamed={(title) => {
          setRenaming(false);
          renameThread(row.key, title);
        }}
        onOpen={() => openRow({ ...row, attentionId: row.attentionId ?? waitingTab(board, row.chat) }, context)}
        {...rowDetails(row, context)}
        relabel={{ labels: labelsOf(state), onChange: (id) => setLabel([row.key], id) }}
      />
    </section>
  );
}
