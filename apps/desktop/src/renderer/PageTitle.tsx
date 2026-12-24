import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { ownsSession } from "../shared/types";
import { ME } from "./BoardSections";
import { NameInput } from "./NameInput";
import { renameThread } from "./queries";
import type { Shell } from "./shell";
import { Avatar, BotAvatar } from "./ui/Avatar";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { NameIn } from "./ui/NameIn";

/** Whose page lists the session shown: its bot's, or its maker's (yours, ME). */
function whoseIs({ state, view, taskRoot }: Shell): string | undefined {
  const remote = view.kind === "remote" ? state.remoteTasks.find((t) => t.id === view.taskId) : undefined;
  if (remote) return remote.own ? ME : remote.creatorId;
  if (!taskRoot) return undefined;
  if (state.bots.some((b) => b.id === taskRoot.botId)) return taskRoot.botId;
  return ownsSession(taskRoot, state.accountId) ? ME : taskRoot.creator?.id;
}

/**
 * The person's or the bot's page a session was opened from, if that lists it. Null for one opened from anywhere else, or for
 * another's gone on to from there (from the sidebar, say).
 */
export function openedFrom(shell: Shell) {
  const { behind, at } = shell;
  if (behind?.page.kind !== "person" && behind?.page.kind !== "bot") return null;
  const { page, name } = behind;
  const here = page.projectId === null || page.projectId === at?.projectId;
  return here && whoseIs(shell) === (page.kind === "person" ? page.personId : page.botId) ? { page, name } : null;
}

/**
 * A page's breadcrumbs, before its title. The arrow and first board name share a button. Each board's name opens it. A session
 * opened from a person's page, or a bot's, has that page's, and that page after them (the user's call, Dec 24: "when i click on
 * a person and then a session i expect the breadcrumbs to grow"), its name going back to it.
 */
export function Crumb({ shell }: { shell: Shell }) {
  const { back, allBoard, goBack } = shell;
  const from = openedFrom(shell);
  // A person's page of every project's sessions has no project's name.
  const project = from?.page.kind === "person" && from.page.projectId === null ? null : back;
  const arrow = <ArrowLeft size={16} className="crumb-arrow" aria-hidden />;
  return (
    <>
      {allBoard && (
        <>
          <button type="button" className="crumb" onClick={() => goBack("all")}>
            {arrow}
            All projects
          </button>
          <CrumbSeparator />
        </>
      )}
      {project && (
        <>
          <button type="button" className="crumb" onClick={() => goBack("project")}>
            {!allBoard && arrow}
            {project.name}
          </button>
          <CrumbSeparator />
        </>
      )}
      {from && (
        <>
          <button type="button" className="crumb" onClick={() => goBack()}>
            {from.page.kind === "person" ? <Avatar name={from.name} /> : <BotAvatar id={from.page.botId} />}
            {from.name}
          </button>
          <CrumbSeparator />
        </>
      )}
    </>
  );
}

/**
 * A session's page's title: its name, whichever of its tabs shows; one of yours, typed over. A bot's, opened from its page, says
 * Session: it's the only one, and its name is its bot's, said just before it.
 */
export function ChatTitle({ shell }: { shell: Shell }) {
  const { state, agentThread, taskRoot } = shell;
  if (openedFrom(shell)?.page.kind === "bot") return <span className="bar-title">Session</span>;
  if (taskRoot && ownsSession(taskRoot, state.accountId)) return <EditableTitle key={taskRoot.id} id={taskRoot.id} text={taskRoot.title} label="Session name" onRename={(title) => renameThread(taskRoot.id, title)} />;
  const { id = "", title = "New session" } = taskRoot ?? agentThread ?? {};
  return <NameIn id={id} className="bar-title" text={title} />;
}

/** A page's title, typed over where it shows, double-clicked: a session's, or a bot's. */
export function EditableTitle({ id, text, label, onRename }: { id: string; text: string; label: string; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <NameIn id={id} className="bar-title session-title" text={text} onDoubleClick={() => setEditing(true)} />;
  return (
    <NameInput className="bar-title session-rename" label={label} value={text} onDone={(name) => {
      setEditing(false);
      if (name) onRename(name);
    }} />
  );
}
