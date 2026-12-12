import type { Thread } from "../shared/types";
import { currentAccount } from "./account";
import { installId } from "./analytics";
import { cloudState } from "./cloud";

/**
 * Who's making a chat (signed out, no one), who alone can change it, on which computer (`devices.install_id`), and its team:
 * that of the chat it's made beside (`beside`: an agent's or a reviewer's task's manager), else the one shown now.
 */
export async function origin(beside?: Pick<Thread, "teamId">): Promise<Pick<Thread, "creator" | "deviceId" | "teamId">> {
  const account = await currentAccount();
  const name = account?.email?.split("@")[0] || "You";
  const teamId = beside?.teamId ?? cloudState().currentTeam;
  return { ...(account ? { creator: { id: account.id, name } } : {}), deviceId: installId(), ...(teamId && { teamId }) };
}
