import { queryOptions } from "@tanstack/react-query";
import { createContext, useEffect, useLayoutEffect } from "react";
import type { AppState, RemoteTask } from "../shared/types";
import { api } from "./api";
import type { Scope } from "./Kanban";
import { queryClient, stateKey, useReadChoice } from "./queries";
import type { View } from "./shell";

export const OpeningRemote = createContext<string | null>(null);
const RECENT = 8;

/** Includes the viewer's private outbox. Keep it in this window, never in the board's disk snapshot. */
export const remoteKey = (task: Pick<RemoteTask, "id" | "teamId">, viewer: string) => ["remote-task", viewer, task.teamId, task.id] as const;
export const remoteQuery = (task: RemoteTask, viewer: string) => queryOptions({
  queryKey: remoteKey(task, viewer),
  queryFn: () => api.remoteTask(task.id, { teamId: task.teamId, userId: viewer }),
  gcTime: 5 * 60_000,
});

/** Pointing at or focusing a row outside the recent set starts the same read as opening it. */
export function readRemote(task: RemoteTask) {
  const cloud = queryClient.getQueryData<AppState>(stateKey)?.cloud;
  if (cloud?.me && !cloud.cached && task.teamId === cloud.currentTeam) void queryClient.prefetchQuery(remoteQuery(task, cloud.me.id));
}

function useRecentChats({ cloud, remoteTasks }: AppState, board: Scope | null) {
  const viewer = cloud.me?.id;
  const team = cloud.currentTeam;
  // A sign-out, team switch or task disappearing must discard even a read that's still in flight.
  useLayoutEffect(() => {
    const shared = new Set(remoteTasks.map((t) => t.id));
    queryClient.removeQueries({
      queryKey: ["remote-task"],
      predicate: ({ queryKey: [, user, org, id] }) => user !== viewer || org !== team || typeof id !== "string" || !shared.has(id),
    });
  }, [viewer, team, remoteTasks]);
  const project = board?.kind === "all" ? null : board?.project.id;
  useEffect(() => {
    if (!viewer || !team || cloud.cached || project === undefined) return;
    const queue = remoteTasks.filter((t) => t.teamId === team && t.projectId && (project === null || t.projectId === project))
      .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT);
    // Two reads at a time. Leaving the board retires this queue. A click joins an existing read or goes straight through.
    const read = async () => {
      for (let task = queue.shift(); task; task = queue.shift()) {
        await queryClient.prefetchQuery(remoteQuery(task, viewer));
      }
    };
    void read();
    void read();
    return () => { queue.length = 0; };
  }, [viewer, team, cloud.cached, project, remoteTasks]);
}

/** On a cold read keep the current page until the transcript and tabs can appear together. */
export function useRemoteNavigation(state: AppState, board: Scope | null, view: View, nav: { setView: (view: View) => void; openFrom: (view: View) => void }) {
  useRecentChats(state, board);
  const { pick, cancel, loading } = useReadChoice();
  const viewer = state.cloud.me?.id;
  useLayoutEffect(() => {
    cancel();
    window.addEventListener("pointerdown", cancel, true);
    window.addEventListener("keydown", cancel, true);
    return () => {
      window.removeEventListener("pointerdown", cancel, true);
      window.removeEventListener("keydown", cancel, true);
    };
  }, [cancel, view, viewer, state.cloud.currentTeam]);
  const openRemote = (taskId: string, chatId: string | null = null) => {
    const task = state.remoteTasks.find((t) => t.id === taskId);
    if (!task || !viewer) return;
    const query = remoteQuery(task, viewer);
    // A link goes to the exact chat. If it disappeared, stay here rather than silently opening the Main agent.
    if (chatId) {
      const read = queryClient.fetchQuery({ ...query, staleTime: 0 }).then((chats) => {
        if (!chats.some((chat) => chat.id === chatId)) {
          void queryClient.invalidateQueries({ queryKey: ["shared-chat", viewer, task.teamId, chatId] });
          throw new Error("This chat is no longer shared.");
        }
      });
      return pick(taskId, read, () => nav.openFrom({ kind: "remote", taskId, chatId }));
    }
    // Opened from a person's page, Back goes to it.
    const open = () => (view.kind === "person" ? nav.openFrom : nav.setView)({ kind: "remote", taskId, chatId });
    if (queryClient.getQueryData(query.queryKey)) return open();
    pick(taskId, queryClient.ensureQueryData(query), open);
  };
  return { openRemote, openingRemote: loading };
}
