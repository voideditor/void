import { skipToken, useQuery } from "@tanstack/react-query";
import { ownsSession, type AppState } from "../shared/types";
import { api } from "./api";
import { useAppState } from "./queries";
import { crumbsOf, remoteCrumbs } from "./chatCrumbs";
import { taskRootOf } from "./shell";

/** Opening a shared task on the sending computer can link straight back to the sender's own chat. */
function activeHere(state: AppState, id: string, taskId: string) {
  const local = state.threads.find((thread) => thread.id === id);
  if (!local || local.archivedAt || !ownsSession(local, state.accountId)) return false;
  const root = taskRootOf(state, local);
  return root.id === taskId && root.visibility === "shared" && !root.archivedAt && ownsSession(root, state.accountId);
}

/** Only show a teammate’s chat name if both the chat and its task are still visible to this viewer. */
export function useSharedChat(id: string) {
  const state = useAppState();
  const teamId = state?.cloud.cached ? null : state?.cloud.currentTeam;
  const userId = state?.cloud.me?.id;
  const { data, isError } = useQuery({
    queryKey: ["shared-chat", userId, teamId, id],
    queryFn: teamId && userId ? () => api.sharedChat(id, { teamId, userId }) : skipToken,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  if (!state || !data || isError) return;
  // A chat from another session, this computer's or a teammate's: away (docs/design.md, Link), where it is on hover.
  if (data.local) return activeHere(state, id, data.taskId) ? { title: data.title, chat: id, away: crumbsOf(state, id) } : undefined;
  const task = state.remoteTasks.find((t) => t.teamId === teamId && t.id === data.taskId);
  if (!task) return;
  return { title: data.title, chat: { taskId: data.taskId, chatId: id }, away: remoteCrumbs(state, task, data.title) };
}
