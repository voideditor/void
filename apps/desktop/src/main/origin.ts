import type { Thread } from "../shared/types";
import { currentAccount } from "./account";
import { installId } from "./analytics";
import { cloudState } from "./cloud";

/** The signed-in person at the time they write. A cached display name must match the active account. */
export async function currentSender(): Promise<Thread["creator"]> {
  const account = await currentAccount();
  if (!account) return undefined;
  const { me } = cloudState();
  return me?.id === account.id ? me : { id: account.id, name: account.email?.split("@")[0] || "You" };
}

/**
 * Who's making a chat (signed out, no one), who alone can change it, on which computer (`devices.install_id`), and its team:
 * that of the chat it's made beside (`beside`: an agent's task's manager), else the one shown now.
 */
export async function origin(beside?: Pick<Thread, "teamId">): Promise<Pick<Thread, "creator" | "deviceId" | "teamId">> {
  const creator = await currentSender();
  const teamId = beside?.teamId ?? cloudState().currentTeam;
  return { ...(creator && { creator }), deviceId: installId(), ...(teamId && { teamId }) };
}
