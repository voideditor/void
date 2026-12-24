import { useRef, useState, type ReactNode } from "react";
import type { Bot } from "../shared/types";
import { botDraftKey, startBotSession } from "./boxTasks";
import { Composer } from "./Composer";
import { setDraft, useDraftOf } from "./composerDrafts";
import { useOpenIn } from "./fileMenu";
import { Find } from "./find/FindBar";
import { agentRows, type MenuContext } from "./Kanban";
import { Crumb, EditableTitle, SessionTitle } from "./PageTitle";
import { PermissionPicker } from "./PermissionPicker";
import type { ProjectAgentView } from "./projectAgentActions";
import { InstructionsField, ProjectAgentModel, useInstructions } from "./ProjectAgentSetup";
import { changeBot, renameThread, useProjectStatus } from "./queries";
import { renameMenu, rowDetails } from "./rowMenus";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { TaskRow } from "./TaskRow";
import { Triggers } from "./Triggers";
import { BotAvatar } from "./ui/Avatar";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { EmptyState } from "./ui/EmptyState";

/*
 * A bot's page (docs/design.md, A bot): its title bar; what it does and what triggers it; then its one session, a chat as any
 * (App.tsx ChatPage). Till something's sent to it there's no session: BotPage has the box that sends it the first message.
 */

type Page = { shell: Shell; actions: ShellActions; bot: Bot };

/**
 * Its title bar: its crumbs › its face and name (double-clicked, typed over), and Run now. On another of its sessions, that
 * one's name after the bot's, which goes back to its page. `children`, at its right end.
 */
export function BotBar({ shell, actions, bot, children }: Page & { children?: ReactNode }) {
  const { thread, taskRoot } = shell;
  const other = thread?.id === taskRoot?.id ? undefined : thread;
  return (
    <header className="bar page-title">
      <Crumb shell={shell} />
      {other ? (
        <>
          <button type="button" className="crumb" onClick={() => actions.openBot(bot)}>
            <BotAvatar id={bot.id} />
            {bot.name}
          </button>
          <CrumbSeparator />
          <SessionTitle key={other.id} task={other} />
        </>
      ) : (
        <>
          <BotAvatar id={bot.id} />
          <EditableTitle key={bot.id} id={bot.id} text={bot.name} label="Bot name" onRename={(name) => changeBot(bot.id, { name })} />
        </>
      )}
      <span className="task-facts">
        {!other && (
          <button type="button" className="button small" disabled={!bot.instructions} onClick={() => actions.runBot(bot)}>
            Run now
          </button>
        )}
        {children}
      </span>
    </header>
  );
}

/** Over its session: what it does, what triggers it, and its other sessions, once it has any. */
export function BotSetup({ shell, actions, bot }: Page) {
  return (
    <section className="bot-setup" aria-label="Setup">
      <Instructions bot={bot} isNew={!shell.thread} />
      <Triggers bot={bot} />
      <OtherSessions shell={shell} actions={actions} bot={bot} />
    </section>
  );
}

/** What it does: its first two lines, its session having the page's room; clicked, or with nothing written, all of it, to type in, till it's left. `isNew`, nothing sent to it yet: its instructions first, typed in at once. */
function Instructions({ bot, isNew }: { bot: Bot; isNew: boolean }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const field = useInstructions("bot", bot, box);
  const [typing, setTyping] = useState(false);
  if (!typing && field.value) {
    return (
      <button type="button" className="instructions-line" onClick={() => setTyping(true)}>
        <span>{field.value}</span>
      </button>
    );
  }
  const leave = () => {
    field.leave();
    setTyping(false);
  };
  return <InstructionsField ref={box} {...field} onFocus={() => setTyping(true)} leave={leave} placeholder="What should it do each time it’s triggered?" autoFocus={typing || isNew} />;
}

/** The sessions its own has started, a row each; nothing with none (the user's call, Dec 24: "bots are just 1 session (by default)"). */
function OtherSessions({ shell: { state, agentChats }, actions, bot }: Page) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const statuses = useProjectStatus(bot.projectId) ?? {};
  const openIn = useOpenIn();
  const project = state.projects.find((p) => p.id === bot.projectId);
  if (!project || !agentChats?.length) return null;
  return (
    <section aria-label="Sessions">
      <h2 className="setup-head">Sessions</h2>
      <div className="kanban-tasks session-list">
        {agentRows(state, project, statuses, agentChats.map((a) => a.chat)).map((row) => {
          const { chat } = row;
          const context: MenuContext = { state, projects: [project], statuses, actions, openIn, rename: () => setRenaming(chat.id) };
          const branch = agentChats.find((a) => a.chat.id === chat.id)?.branch;
          const remove = () => (branch ? actions.removeAgent(chat.id, project.id, branch.path, `“${chat.title}”`) : actions.remove(chat.id));
          return (
            <TaskRow
              key={chat.id}
              row={row}
              who={null}
              menu={[...renameMenu(chat, context), "separator", { label: "Delete…", key: "d", danger: true, run: remove }]}
              renaming={renaming === chat.id}
              selected={false}
              onRenamed={(title) => {
                setRenaming(null);
                renameThread(chat.id, title);
              }}
              onOpen={() => actions.openChat(chat.id)}
              {...rowDetails(row, context)}
            />
          );
        })}
      </div>
    </section>
  );
}

/** Its page before its session: the box where a chat's is, its model and Permissions the bot's own. */
export function BotPage({ shell, actions, view }: { shell: Shell; actions: ShellActions; view: ProjectAgentView }) {
  const bot = shell.state.bots.find((b) => b.id === view.agentId);
  if (!bot) return null;
  return (
    <div className="bot-page" data-agent={bot.id}>
      <BotBar shell={shell} actions={actions} bot={bot} />
      <Find id={`bot:${bot.id}`} region="main" />
      <BotSetup key={bot.id} shell={shell} actions={actions} bot={bot} />
      <EmptyState>No messages yet</EmptyState>
      <FirstMessage shell={shell} actions={actions} bot={bot} />
    </div>
  );
}

function FirstMessage({ shell, actions, bot }: Page) {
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
          trailing={
            <div className="composer-settings">
              <ProjectAgentModel kind="bot" agent={bot} onOpenSettings={actions.openApiKeys} />
              <PermissionPicker value={bot.autoApprove} onChange={(autoApprove) => changeBot(bot.id, { autoApprove })} />
            </div>
          }
          onSubmit={send}
        />
      </div>
    </div>
  );
}
