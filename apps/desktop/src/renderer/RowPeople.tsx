import { User, Users } from "lucide-react";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

/**
 * A row's who, a task's or a bot's: who sees it, the team (`Users`) or just its maker (`User`; null, it's no one's to say:
 * nothing there), then who made it (their face, their name its tooltip).
 */
export function RowPeople({ shared, person }: { shared: boolean | null; person: string | null }) {
  const sharing = shared ? "Shared with team" : "Only you";
  return (
    <>
      <span className="task-share">
        {shared !== null && (
          <Tip label={sharing}>
            <span className="task-share-icon" role="img" aria-label={sharing}>
              {shared ? <Users size={14} /> : <User size={14} />}
            </span>
          </Tip>
        )}
      </span>
      <span className="task-person">
        {person && (
          <Tip label={person}>
            <span className="task-avatar">
              <Avatar name={person} />
            </span>
          </Tip>
        )}
      </span>
    </>
  );
}
