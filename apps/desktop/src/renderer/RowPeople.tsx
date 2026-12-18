import { User } from "lucide-react";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

/** Who made the task or bot. */
export function RowPerson({ person }: { person: string | null }) {
  return (
    <span className="task-person">
      {person && (
        <Tip label={person}>
          <span className="task-avatar">
            <Avatar name={person} />
          </span>
        </Tip>
      )}
    </span>
  );
}

/** Only Just me tasks show an icon after the change counts. */
export function RowShare({ shared }: { shared: boolean | null }) {
  if (shared !== false) return null;
  return (
    <Tip label="Just me">
      <span className="task-share-icon" role="img" aria-label="Just me">
        <User size={14} />
      </span>
    </Tip>
  );
}
