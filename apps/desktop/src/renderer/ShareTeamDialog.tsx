import { useEffect, useRef } from "react";
import type { CloudState, Team } from "../shared/types";
import { api } from "./api";
import { useConfirm, type Confirm } from "./ConfirmDialog";
import { queryClient, stateKey } from "./queries";
import { report } from "./ui/ErrorPopups";

/**
 * What sharing with a team does, said as it's asked (main/sharing.ts; the user's call, Dec 20: "that modal thing that allows
 * us to securely store their data (sessions, memories, skill files) across team, private and never trained on").
 */
export const sharingTerms = (team: string) =>
  `Void will securely store your sessions, memories and skills so everyone in ${team} can see them. They stay private to the team and are never used to train AI. Just me sessions stay on this computer.`;

/**
 * Share with a team, asked first: as someone's invited to it (Cancel leaves it as it is), or about one they've joined
 * (`joined`: Not now, not asked again; Share shows it). Whether it's shared with now.
 */
export async function askToShare(confirm: Confirm, team: Team, joined: boolean): Promise<boolean> {
  const yes = await confirm({ title: `Share your work with ${team.name}?`, description: sharingTerms(team.name), action: "Share", ...(joined && { cancel: "Not now" }) });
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
