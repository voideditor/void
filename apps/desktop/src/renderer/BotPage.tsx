import { useMemo, useRef, useState, type ReactNode } from "react";
import { sessionOf } from "../shared/bots";
import type { Bot } from "../shared/types";
import { useOpenIn } from "./fileMenu";
import { Find } from "./find/FindBar";
import { chatRows, useBoardStatuses, type LocalRow, type MenuContext } from "./Kanban";
import { labelsOf, setLabel } from "./labels";
import { EditableTitle } from "./PageTitle";
import { PermissionPicker } from "./PermissionPicker";
import type { ProjectAgentView } from "./projectAgentActions";
import { InstructionsField, ProjectAgentModel, useInstructions } from "./ProjectAgentSetup";
import { changeBot, renameThread, STATUS_EVERY } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { menuOf, renameMenu, rowDetails } from "./rowMenus";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { TaskRow } from "./TaskRow";
import { sessionTabsOf } from "./taskTabs";
import { Triggers } from "./Triggers";
import { BotAvatar } from "./ui/Avatar";

type Page = { shell: Shell; actions: ShellActions; bot: Bot };

/**
 * A bot's page (docs/design.md, A bot): its face and name (double-clicked, typed over), and Run now; what it does and what
 * triggers it, then its session, a row as on a person's page (the user's call, Dec 24: "bots shouldnt show their chat they
 * should show the triggers and then the session like sessions appear in the peoples' pages"); at its foot its model and
 * Permissions.
 */
export function BotPage({ shell, actions, view, crumb }: { shell: Shell; actions: ShellActions; view: ProjectAgentView; crumb: ReactNode }) {
  const bot = shell.state.bots.find((b) => b.id === view.agentId);
  if (!bot) return null;
  return (
    <div className="bot-page" data-agent={bot.id}>
      <header className="bar page-title">
        {crumb}
        <BotAvatar id={bot.id} />
        <EditableTitle id={bot.id} text={bot.name} label="Bot name" onRename={(name) => changeBot(bot.id, { name })} />
        <span className="task-facts">
          <RunNow bot={bot} onRun={actions.runBot} />
        </span>
      </header>
      <Find id={`bot:${bot.id}`} region="main" />
      <div className="kanban-scroll">
        <div className="kanban-tasks session-list">
          <Instructions key={bot.id} bot={bot} />
          <Triggers bot={bot} />
          <Sessions shell={shell} actions={actions} bot={bot} />
        </div>
        <div className="agent-setup-foot">
          <ProjectAgentModel kind="bot" agent={bot} onOpenSettings={actions.openApiKeys} />
          <PermissionPicker value={bot.autoApprove} onChange={(autoApprove) => changeBot(bot.id, { autoApprove })} />
        </div>
      </div>
    </div>
  );
}

/** A run, asked for once at a time: its session's row says it's at work, from when it has it. */
function RunNow({ bot, onRun }: { bot: Bot; onRun: ShellActions["runBot"] }) {
  const [asked, setAsked] = useState(false);
  const run = () => {
    setAsked(true);
    void onRun(bot).finally(() => setAsked(false));
  };
  return (
    <button type="button" className="button small" disabled={!bot.instructions || asked} onClick={run}>
      Run now
    </button>
  );
}

function Instructions({ bot }: { bot: Bot }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const field = useInstructions("bot", bot, box);
  return <InstructionsField ref={box} {...field} placeholder="What should it do each time it’s triggered?" autoFocus={!bot.instructions} />;
}

/** Its session, then those that one has started, newest first; nothing till it has one. */
function Sessions({ shell: { state }, actions, bot }: Page) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const openIn = useOpenIn();
  const projects = useMemo(() => state.projects.filter((p) => p.id === bot.projectId), [state.projects, bot.projectId]);
  const { statuses } = useBoardStatuses(state, projects, STATUS_EVERY);
  const own = sessionOf(state.threads, bot.id);
  if (!own) return null;
  const others = sessionTabsOf(state, own).reverse();
  const contextOf = ({ chat }: LocalRow): MenuContext => ({ state, projects, statuses, actions, openIn, rename: () => setRenaming(chat.id) });
  /** One it started goes with its branch, as its tab's × takes it. */
  const otherMenu = (row: LocalRow): MenuEntry[] => {
    const { id, title, projectId } = row.chat;
    const branch = others.find((o) => o.chat.id === id)?.branch;
    const remove = () => (branch && projectId ? actions.removeAgent(id, projectId, branch.path, `“${title}”`) : actions.remove(id));
    return [...renameMenu(row.chat, contextOf(row)), "separator", { label: "Delete…", key: "d", danger: true, run: remove }];
  };
  return (
    <section aria-label="Sessions">
      <h2 className="setup-head">{others.length > 0 ? "Sessions" : "Session"}</h2>
      {chatRows(state, statuses, [own, ...others.map((o) => o.chat)]).map((row) => (
        <TaskRow
          key={row.key}
          row={row}
          menu={row.chat === own ? menuOf(row, contextOf(row), "page") : otherMenu(row)}
          renaming={renaming === row.key}
          selected={false}
          onRenamed={(title) => {
            setRenaming(null);
            renameThread(row.key, title);
          }}
          onOpen={() => actions.openChat(row.chat.id)}
          {...rowDetails(row, { ...contextOf(row), projects: [] })}
          relabel={row.chat === own ? { labels: labelsOf(state), onChange: (id) => setLabel([row.key], id) } : undefined}
        />
      ))}
    </section>
  );
}
