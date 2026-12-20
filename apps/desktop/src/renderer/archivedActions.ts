import { api } from "./api";
import { lightDeleteOf } from "./lit";
import { queryClient, stateKey } from "./queries";
import { whenSettingsRead } from "./SettingsModal";
import type { Shell } from "./shell";
import { report } from "./ui/ErrorPopups";

/**
 * Settings › Closed chats' and Archived worktrees' Delete all (the user's call, Dec 20: "for archived worktrees/closed chats,
 * top right side should have a delete all button"): every one of them gone, asked once ("obviously with delete ask for
 * permission").
 */
export function archivedActions(s: Shell) {
  const asked = (what: string, n: number, gone: string) =>
    s.confirm({ title: `Delete ${n === 1 ? `1 ${what}` : `${n} ${what}s`}?`, description: `Deletes ${gone}. Can’t be undone.`, action: "Delete all", danger: true });
  return {
    removeAll: (threadIds: string[]) => {
      if (!threadIds.length) return;
      void (async () => {
        if (!(await asked("closed chat", threadIds.length, threadIds.length === 1 ? "its chat" : "their chats"))) return;
        for (const id of threadIds) queryClient.setQueryData(stateKey, await api.deleteThread(id));
      })().catch(report);
    },
    deleteWorktrees: (trees: { projectId: string; path: string }[]) => {
      if (!trees.length) return;
      void (async () => {
        if (!(await asked("archived worktree", trees.length, trees.length === 1 ? "its folder" : "their folders"))) return;
        for (const { projectId, path } of trees) queryClient.setQueryData(stateKey, (await api.deleteWorktree(projectId, path)).state);
      })().catch(report);
    },
  };
}

/**
 * Delete project… (a project's menu): its own settings over Settings' Team, at their end, Delete project lit there (the user's
 * call, Dec 20: delete is "in that project's settings and at the bottom"; it lit the project's row in Team, its trash there,
 * till then).
 */
export function projectDeleteActions(s: Shell) {
  return {
    showProjectDelete: (projectId: string) =>
      whenSettingsRead(() => {
        s.setInviting(false);
        s.setSettingsSection("share");
        s.setSettingsOpen(true);
        // The project's page once Settings is up, so it's the one on top, its focus and clicks its own (opened with it, Settings
        // took them, the project's page under it as far as they went), as a link of Team's list opens it.
        setTimeout(() => {
          lightDeleteOf(projectId);
          s.setProjectSettingsFor(projectId);
        });
      }),
  };
}
