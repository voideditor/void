import { Fragment, useState } from "react";
import { ownsSession } from "../shared/types";
import { ME, nameOf } from "./BoardSections";
import { botPage, type BotView } from "./botActions";
import { NameInput } from "./NameInput";
import { renameThread } from "./queries";
import type { PersonView, Shell } from "./shell";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { NameIn } from "./ui/NameIn";

/** Whose page lists the session shown: its maker's (yours, ME). */
function whoseIs({ state, view, taskRoot }: Shell): string | undefined {
  const remote = view.kind === "remote" ? state.remoteTasks.find((t) => t.id === view.taskId) : undefined;
  if (remote) return remote.own ? ME : remote.creatorId;
  return taskRoot && ownsSession(taskRoot, state.accountId) ? ME : taskRoot?.creator?.id;
}

/**
 * The page the session shown is under: a bot's, its bot's, wherever it was opened from; anyone else's, their page if it was
 * opened from there. None for one opened from anywhere else, or for another's gone on to from there (from the sidebar, say).
 */
export function pageOver(shell: Shell): { page: BotView | PersonView; name: string } | null {
  const { state, fromPerson: from, at, taskRoot } = shell;
  const bot = state.bots.find((b) => b.id === taskRoot?.botId);
  if (bot) return { page: botPage(bot), name: bot.name };
  if (!from || from.personId !== whoseIs(shell) || (from.projectId !== null && from.projectId !== at?.projectId)) return null;
  const name = nameOf(state, from.personId);
  return name === null ? null : { page: from, name };
}

/**
 * A page's crumbs, before its title: its project's board, and first, for one opened from there, All projects'; then, for a
 * session opened from a person's page, or a bot's, that page (the user's call, Dec 24: "when i click on a person and then a
 * session i expect the breadcrumbs to grow").
 */
export function Crumb({ shell }: { shell: Shell }) {
  const { back, allBoard, openCrumb, openList } = shell;
  const over = pageOver(shell);
  // A person's page of every project's sessions has no project's name.
  const project = over?.page.projectId === null ? null : back;
  const crumbs: [name: string, open: () => void][] = [
    ...(allBoard ? [["All projects", () => openCrumb("all")] as [string, () => void]] : []),
    ...(project ? [[project.name, () => openCrumb("project")] as [string, () => void]] : []),
    ...(over ? [[over.name, () => openList(over.page)] as [string, () => void]] : []),
  ];
  return crumbs.map(([name, open], i) => (
    <Fragment key={i}>
      <button type="button" className="crumb" onClick={open}>
        {name}
      </button>
      <CrumbSeparator />
    </Fragment>
  ));
}

/**
 * A session's page's title: its name, whichever of its tabs shows; one of yours, typed over. A bot's says Session: it's the only
 * one, and its name is its bot's, said just before it.
 */
export function ChatTitle({ shell }: { shell: Shell }) {
  const { state, agentThread, taskRoot } = shell;
  if (pageOver(shell)?.page.kind === "bot") return <span className="bar-title">Session</span>;
  if (taskRoot && ownsSession(taskRoot, state.accountId)) return <EditableTitle key={taskRoot.id} id={taskRoot.id} text={taskRoot.title} label="Session name" onRename={(title) => renameThread(taskRoot.id, title)} />;
  const { id = "", title = "New session" } = taskRoot ?? agentThread ?? {};
  return <NameIn id={id} className="bar-title" text={title} />;
}

/**
 * A page's title, a session's or a bot's: clicked, typed in where it shows, all of it picked out to type over (the user's call,
 * Dec 23: "sessnin name should be editable"; a double-click only, before, wasn't found).
 */
export function EditableTitle({ id, text, label, onRename }: { id: string; text: string; label: string; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <NameIn id={id} className="bar-title session-title" text={text} onClick={() => setEditing(true)} />;
  return (
    <NameInput className="bar-title session-rename" label={label} value={text} onDone={(name) => {
      setEditing(false);
      if (name) onRename(name);
    }} />
  );
}
