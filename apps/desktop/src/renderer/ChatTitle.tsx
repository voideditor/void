import { useState } from "react";
import { ownsSession, type ThreadInfo } from "../shared/types";
import { NameIn } from "./ui/NameIn";
import { NameInput } from "./NameInput";
import { renameThread } from "./queries";
import type { Shell } from "./shell";
import { CrumbSeparator } from "./ui/CrumbSeparator";

/* A page's title bar's crumbs and title (App.tsx): its project's page, then its session's title. */

/** A page's crumbs, before its title: its project's page, and first, for one opened from there, All projects' board. */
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

/**
 * A chat's page's crumbs and title: its project › its tab bar's own chat's title, its session's (pageOf), yours to rename, the same
 * on each of its tabs (the user's call, Dec 31: every agent of a session on one bar, nothing moving as another's picked).
 */
export function ChatTitle({ shell }: { shell: Shell }) {
  const { state, agentThread, taskRoot, page } = shell;
  return (
    <>
      <Crumb shell={shell} />
      {page && taskRoot && ownsSession(taskRoot, state.accountId) ? (
        <SessionTitle key={page.id} task={page} />
      ) : (
        <NameIn id={page?.id ?? agentThread?.id ?? ""} className="bar-title" text={page?.title ?? agentThread?.title ?? "New session"} />
      )}
    </>
  );
}
