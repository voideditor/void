import type { Team } from "../../shared/types";
import { useConfirm } from "../ConfirmDialog";
import { askToShare, askToStopSharing } from "../ShareTeamDialog";
import { showError } from "../ui/ErrorPopups";
import { Switch } from "../ui/Switch";
import { Setting } from "./ProjectSettings";

/**
 * Team sharing, its owners' switch for everyone in the team (main/sharing.ts; the user's call, Dec 21: "Who decides ... yes
 * this sounds good"): on, its members' sessions, memories and skills are shared in it; off, it's local only. Turned on, the
 * Share dialog asks first, as inviting someone does; turned off, what that does is asked first. Others see whether it's on
 * where its switch is, as they see its name (the user's rule, Dec 20: "it should consistently go in the place where it is
 * editable").
 */
export function TeamSharing({ team, shared }: { team: Team; shared: boolean }) {
  const confirm = useConfirm();
  if (team.role !== "owner") {
    return (
      <Setting label="Team sharing">
        <span className="setting-readonly">{shared ? "On" : "Off"}</span>
      </Setting>
    );
  }
  const change = (on: boolean) =>
    void (on ? askToShare(confirm, team, false, true) : askToStopSharing(confirm, team))
      .catch((err: unknown) => showError(on ? "Couldn’t turn on team sharing" : "Couldn’t turn off team sharing", err));
  return (
    <Setting label="Team sharing" tip="Shares everyone’s sessions, memories and skills in the team. Off, they stay on each person’s computer." className="setting-switch">
      <Switch label="Team sharing" checked={shared} onChange={change} />
    </Setting>
  );
}
