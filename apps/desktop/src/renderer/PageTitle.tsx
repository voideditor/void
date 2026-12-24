import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import type { ThreadInfo } from "../shared/types";
import { NameInput } from "./NameInput";
import { renameThread } from "./queries";
import type { Shell } from "./shell";
import { CrumbSeparator } from "./ui/CrumbSeparator";
import { NameIn } from "./ui/NameIn";

/** The arrow and first board name share a button. Each name opens its own board. */
export function Crumb({ shell: { back, allBoard, goBack } }: { shell: Shell }) {
  const arrow = <ArrowLeft size={16} className="crumb-arrow" aria-hidden />;
  return (
    (back || allBoard) && (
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
        {back && (
          <>
            <button type="button" className="crumb" onClick={() => goBack("project")}>
              {!allBoard && arrow}
              {back.name}
            </button>
            <CrumbSeparator />
          </>
        )}
      </>
    )
  );
}

/** A local session's title also names its agents' tabs as a group. */
export const SessionTitle = ({ task }: { task: ThreadInfo }) => <EditableTitle id={task.id} text={task.title} label="Session name" onRename={(title) => renameThread(task.id, title)} />;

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
