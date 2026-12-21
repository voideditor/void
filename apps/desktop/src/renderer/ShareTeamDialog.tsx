import { useEffect, useRef } from "react";
import type { CloudState, Team } from "../shared/types";
import { api } from "./api";
import { useConfirm, type Confirm } from "./ConfirmDialog";
import { queryClient, stateKey } from "./queries";
import { report, showError } from "./ui/ErrorPopups";

/**
 * What sharing with a team does, said as it's asked (main/sharing.ts), in the user's words (Dec 20); What gets shared? shows
 * it all in Finder, one folder of the team's (main/sharedFiles.ts: Void keeps them in files of every team's).
 */
function SharingTerms({ team }: { team: Team }) {
  const show = () =>
    void api
      .sharedFiles(team.id)
      .then((folder) => api.openInEditor("finder", folder))
      .catch((err: unknown) => showError("Couldn’t show what gets shared", err));
  return (
    <>
      Void will securely store your sessions, memories and skills so everyone in {team.name} can see them. Other teams and
      workspaces are not affected.{" "}
      <button type="button" className="link" onClick={show}>What gets shared?</button>
    </>
  );
}

/**
 * Share with a team, asked first: as someone's invited to it (Cancel leaves it as it is), or about one they've joined
 * (`joined`: Not now, not asked again; Share shows it). Whether it's shared with now.
 */
export async function askToShare(confirm: Confirm, team: Team, joined: boolean): Promise<boolean> {
  const yes = await confirm({ title: `Share your work with ${team.name}?`, description: <SharingTerms team={team} />, action: "Share", ...(joined && { cancel: "Not now" }) });
  if (yes) {
    await api.shareTeam(team.id);
    if (joined) await api.switchTeam(team.id);
  } else if (joined) await api.laterTeam(team.id);
  await queryClient.invalidateQueries({ queryKey: stateKey });
  return yes;
}

/** A team joined elsewhere (an invite link, in the browser): asked about once the app sees it (CloudState's ask), in the app. */
export function useShareAsk(cloud: CloudState): void {
  const confirm = useConfirm();
  const asked = useRef<string | null>(null);
  const team = cloud.ask ?? null;
  useEffect(() => {
    if (!team || asked.current === team.id) return;
    asked.current = team.id;
    void askToShare(confirm, team, true).catch(report);
  }, [confirm, team]);
}
