import { ArrowUpRight } from "lucide-react";
import { useEffect, useRef } from "react";
import type { CloudState, Team } from "../shared/types";
import { api } from "./api";
import { useConfirm, type Confirm } from "./ConfirmDialog";
import { queryClient, stateKey } from "./queries";
import { report, showError } from "./ui/ErrorPopups";

/**
 * What sharing with a team does, said as it's asked (main/sharing.ts), in the user's words (Dec 20); Preview shared files ↗ opens
 * it all in Finder, one folder of the team's made afresh each time (main/sharedFiles.ts: Void keeps them in files of every
 * team's, so it's a copy, not a folder that's synced). A link out of the app: its arrow after it (docs/design.md, Link).
 */
function SharingTerms({ team }: { team: Team }) {
  const show = () =>
    void api
      .sharedFiles(team.id)
      .then((folder) => api.openInEditor("finder", folder))
      .catch((err: unknown) => showError("Couldn’t preview the shared files", err));
  return (
    <>
      Void will securely store your sessions, memories and skills so everyone in {team.name} can see them. Other teams and
      workspaces are not affected.{" "}
      <button type="button" className="link away-link" onClick={show}>
        Preview shared files
        <ArrowUpRight size={12} className="away" aria-hidden />
      </button>
    </>
  );
}

/**
 * Share with a team, asked first: as someone's invited to it (Cancel leaves it as it is), or about one they've joined
 * (`joined`: Not now, not asked again; Share shows it). Whether it's shared with now. `owners`: its owners decide, for
 * everyone in it (CloudState's unshared, main/sharing.ts), so anyone else is told so, and nothing's asked.
 */
export async function askToShare(confirm: Confirm, team: Team, joined: boolean, owners = false): Promise<boolean> {
  if (owners && team.role !== "owner") {
    await confirm({ title: `Team sharing is off in ${team.name}`, description: "Only its owners can turn it on, for everyone in the team.", action: "OK", cancelOnBackdrop: true });
    return false;
  }
  const yes = await confirm({ title: `Share your work with ${team.name}?`, description: <SharingTerms team={team} />, action: "Share", ...(joined && { cancel: "Not now" }) });
  if (yes) {
    await api.shareTeam(team.id);
    if (joined) await api.switchTeam(team.id);
  } else if (joined) await api.laterTeam(team.id);
  await queryClient.invalidateQueries({ queryKey: stateKey });
  return yes;
}

/**
 * Team sharing turned off by one of its owners, asked first (main/teamSharing.ts): everyone's sessions come off the team,
 * and Analytics goes off (Settings' switch shows it at once). Whether it's off now.
 */
export async function askToStopSharing(confirm: Confirm, team: Team): Promise<boolean> {
  const yes = await confirm({
    title: `Turn off sharing for ${team.name}?`,
    description: "Everyone’s sessions come off the team and stay on their own computers. Memories and skills stay as they are, and analytics turns off for everyone.",
    action: "Turn off",
  });
  if (yes) {
    await api.stopSharingTeam(team.id);
    await Promise.all([queryClient.invalidateQueries({ queryKey: stateKey }), queryClient.invalidateQueries({ queryKey: ["privacy-mode"] })]);
  }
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
