import { User } from "lucide-react";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

/**
 * Who it's for, one column (the user's call, Dec 19, the board's columns: "the justme move to the who or justme"): Just me
 * on your private tasks (only you see them, so whose is plain), else whose it is, their face (yours on your own once you're
 * signed in, a teammate's on theirs); a bot's, its maker's.
 */
export function RowPerson({ person, shared = null }: { person: string | null; shared?: boolean | null }) {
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
