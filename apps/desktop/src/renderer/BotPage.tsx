import { useMemo, useState, type ReactNode } from "react";
import type { Bot } from "../shared/types";
import { botOf } from "./BoardSections";
import { botDraftKey, startBotSession } from "./boxTasks";
import { Composer } from "./Composer";
import { setDraft, useDraftOf } from "./composerDrafts";
import { PermissionPicker } from "./PermissionPicker";
import { usePageRows } from "./PersonPage";
import type { ProjectAgentView } from "./projectAgentActions";
import { ProjectAgentPage } from "./ProjectAgentPage";
import { ProjectAgentModel, ProjectAgentSetup } from "./ProjectAgentSetup";
import { changeBot } from "./queries";
import { SessionList } from "./SessionRows";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { Triggers } from "./Triggers";
import { BotAvatar } from "./ui/Avatar";
import { EmptyState } from "./ui/EmptyState";

/**
 * A bot's page (docs/design.md, A bot): its face and name, and Run now; its Sessions, as a person's page has theirs, over a box
 * that sends it a message; and its Setup, what it does and what triggers it.
 */
export function BotPage({ shell, actions, view, crumb }: { shell: Shell; actions: ShellActions; view: ProjectAgentView; crumb: ReactNode }) {
  const bot = shell.state.bots.find((b) => b.id === view.agentId);
  if (!bot) return null;
  const pickers = <BotPickers bot={bot} onOpenSettings={actions.openApiKeys} />;
  return (
    <ProjectAgentPage
      shell={shell}
      view={view}
      agent={bot}
      crumb={crumb}
      face={<BotAvatar id={bot.id} />}
      facts={
        <button type="button" className="button small" disabled={!bot.instructions} onClick={() => actions.runBot(bot)}>
          Run now
        </button>
      }
      work={{ label: "Sessions", view: <Sessions bot={bot} shell={shell} actions={actions} pickers={pickers} /> }}
      setup={
        <ProjectAgentSetup key={bot.id} kind="bot" agent={bot} placeholder="What should it do each time it’s triggered?" pickers={pickers}>
          {() => <Triggers bot={bot} />}
        </ProjectAgentSetup>
      }
    />
  );
}

/** Its sessions, newest first, over the box that sends it a message: as a schedule's does, that starts a session. */
function Sessions({ bot, shell, actions, pickers }: { bot: Bot; shell: Shell; actions: ShellActions; pickers: ReactNode }) {
  const { state } = shell;
  const projects = useMemo(() => state.projects.filter((p) => p.id === bot.projectId), [state.projects, bot.projectId]);
  const { board, rows, statuses } = usePageRows(state, projects);
  const own = rows.filter((r) => botOf(board, r)?.id === bot.id);
  return (
    <div className="bot-sessions">
      <SessionList page={`bot ${bot.id}`} state={board} projects={projects} statuses={statuses} actions={actions} from="page" rows={own} empty={<EmptyState>No sessions yet</EmptyState>} />
      <MessageBox bot={bot} shell={shell} pickers={pickers} />
    </div>
  );
}

function MessageBox({ bot, shell, pickers }: { bot: Bot; shell: Shell; pickers: ReactNode }) {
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
          trailing={<div className="composer-settings">{pickers}</div>}
          onSubmit={send}
        />
      </div>
    </div>
  );
}

/** Its model and Permissions, as every box has them: the bot's own, for each session it starts. */
const BotPickers = ({ bot, onOpenSettings }: { bot: Bot; onOpenSettings: () => void }) => (
  <>
    <ProjectAgentModel kind="bot" agent={bot} onOpenSettings={onOpenSettings} />
    <PermissionPicker value={bot.autoApprove} onChange={(autoApprove) => changeBot(bot.id, { autoApprove })} />
  </>
);
