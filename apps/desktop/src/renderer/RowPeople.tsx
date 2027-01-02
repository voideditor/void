import { User } from "lucide-react";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

/** A private session's Just me mark, at its row's right; none, on one shared. */
export function RowPerson({ shared }: { shared: boolean | null }) {
  return <span className="task-person">{shared === false && <JustMe />}</span>;
}

/** Whose a teammate's session is: their avatar, before its name, whole however long that is (Andrew's call, Dec 29: "to the left of their text ... basically inline"). */
export function RowOwner({ person, shared }: { person: string | null; shared: boolean | null }) {
  if (!person || shared === false) return null;
  return (
    <Tip label={person}>
      <span className="task-avatar">
        <Avatar name={person} />
      </span>
    </Tip>
  );
}

/** A private task's mark: its icon, named Just me. */
function JustMe() {
  return (
    <Tip label="Just me">
      <span className="task-share-icon" role="img" aria-label="Just me">
        <User size={14} />
      </span>
    </Tip>
  );
}
