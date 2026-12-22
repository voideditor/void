import { User } from "lucide-react";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

/** A private session's Just me mark, otherwise a teammate's avatar. Leave your own shared sessions blank. */
export function RowPerson({ person, shared }: { person: string | null; shared: boolean | null }) {
  return (
    <span className="task-person">
      {shared === false ? (
        <JustMe />
      ) : (
        person && (
          <Tip label={person}>
            <span className="task-avatar">
              <Avatar name={person} />
            </span>
          </Tip>
        )
      )}
    </span>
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
