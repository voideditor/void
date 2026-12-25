import { Fragment, useState } from "react";
import { ownsSession, type ThreadInfo } from "../shared/types";
import { NameIn } from "./ui/NameIn";
import { NameInput } from "./NameInput";
import { renameThread } from "./queries";
import type { Shell } from "./shell";
import { CrumbSeparator } from "./ui/CrumbSeparator";

/* A page's title bar's crumbs and title (App.tsx): its project's board, the chats over its own, then its own chat's title. */

/** A page's crumbs, before its title: its project's board, and first, for one opened from there, All projects'. */
export function Crumb({ shell: { back, allBoard, openCrumb } }: { shell: Shell }) {
  return (
    back && (
      <>
        {allBoard && (
          <>
            <button type="button" className="crumb" onClick={() => openCrumb("all")}>
              All projects
            </button>
            <CrumbSeparator />
          </>
        )}
        <button type="button" className="crumb" onClick={() => openCrumb("project")}>
          {back.name}
        </button>
        <CrumbSeparator />
      </>
    )
  );
}

/**
 * A local session's title also names its agents' tabs as a group. Clicked, it's typed in where it shows, all of it picked out
 * to type over (the user's call, Dec 23: "sessnin name should be editable"; a double-click only, before, wasn't found).
 */
function SessionTitle({ task }: { task: ThreadInfo }) {
  const [editing, setEditing] = useState(false);
  if (!editing) return <NameIn id={task.id} className="bar-title session-title" text={task.title} onClick={() => setEditing(true)} />;
  return (
    <NameInput className="bar-title session-rename" label="Session name" value={task.title} onDone={(title) => {
      setEditing(false);
      renameThread(task.id, title);
    }} />
  );
}

/** The chats over a page's own (its tab bar's), a crumb each, its session's own first: clicked, that one's page. */
function OverCrumbs({ shell }: { shell: Shell }) {
  return shell.over.map((chat) => (
    <Fragment key={chat.id}>
      <button type="button" className="crumb" onClick={() => shell.openThread(chat.id)}>
        {chat.title}
      </button>
      <CrumbSeparator />
    </Fragment>
  ));
}

/**
 * A chat's page's crumbs and title: its project › the chats over its tab bar's own › that one's title, yours to rename (the
 * user's call, Dec 24: agents "treated as swarm manager", each with a page of its own).
 */
export function ChatTitle({ shell }: { shell: Shell }) {
  const { state, agentThread, taskRoot, page } = shell;
  return (
    <>
      <Crumb shell={shell} />
      <OverCrumbs shell={shell} />
      {page && taskRoot && ownsSession(taskRoot, state.accountId) ? (
        <SessionTitle key={page.id} task={page} />
      ) : (
        <NameIn id={page?.id ?? agentThread?.id ?? ""} className="bar-title" text={page?.title ?? agentThread?.title ?? "New session"} />
      )}
    </>
  );
}
