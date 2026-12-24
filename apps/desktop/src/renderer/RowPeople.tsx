import { User } from "lucide-react";
import { Tip } from "./Tip";
import { Avatar, BotAvatar } from "./ui/Avatar";

/** Whose a session is: a person, or a bot (`bot`, its ID). */
export type Who = { name: string; bot?: string };

export const Face = ({ who: { name, bot } }: { who: Who }) => (bot ? <BotAvatar id={bot} /> : <Avatar name={name} />);

/** A private session's Just me mark, otherwise whose it is, where nothing around it says (`who`). */
export function RowPerson({ who, shared }: { who: Who | null; shared: boolean | null }) {
  return (
    <span className="task-person">
      {shared === false ? (
        <JustMe />
      ) : (
        who && (
          <Tip label={who.name}>
            <span className="task-avatar">
              <Face who={who} />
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
