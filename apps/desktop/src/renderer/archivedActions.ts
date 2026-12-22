import { api } from "./api";
import { lightDeleteOf } from "./ui/light";
import { queryClient, stateKey } from "./queries";
import { readSettings, whenSettingsRead } from "./SettingsModal";
import { readProjectSettings } from "./settings/ProjectSettings";
import { askToShare } from "./ShareTeamDialog";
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
 * Invite people… (the team switcher's): its invite link; a team this computer doesn't share with yet asks first
 * (ShareTeamDialog.tsx: inviting anyone shares with it, main/sharing.ts), and opens it once it's said yes to.
 */
export function inviteActions(s: Shell) {
  return {
    openShare: () => {
      const { cloud } = s.state;
      const team = cloud.teams.find((t) => t.id === cloud.currentTeam);
      if (!team || cloud.shared?.includes(team.id)) return s.setInviting(true);
      void askToShare(s.confirm, team, false, !!cloud.unshared).then((yes) => yes && s.setInviting(true)).catch(report);
    },
  };
}

/**
 * Delete project… (a project's menu): its own settings, alone (no Settings under them: opened with it, Settings took the
 * focus and clicks, and its Team showed a frame first), at their end, Delete project lit there (the user's call, Dec 20:
 * delete is "in that project's settings and at the bottom"; it lit the project's row in Team, its trash there, till then).
 */
export function projectDeleteActions(s: Shell) {
  // Its settings read first, so they open whole (its memory settings and skills too, on this computer for a project of no
  // team's).
  const read = (projectId: string) => {
    const project = s.state.projects.find((p) => p.id === projectId);
    return project ? readProjectSettings(queryClient, project, s.state.cloud) : undefined;
  };
  return {
    /**
     * Delete project… reached (pointed at, or come to by the keyboard): all it waits on as it's picked, read now. Its menu
     * shuts the moment it's picked, so its settings must be there in that frame: read only then, they came a frame or more
     * after (slower Macs, CI's), the menu gone and nothing in its place meanwhile.
     */
    reachProjectDelete: (projectId: string) => void Promise.allSettled([readSettings(), read(projectId)]),
    showProjectDelete: (projectId: string) =>
      whenSettingsRead(() => {
        s.setInviting(false);
        lightDeleteOf(projectId);
        s.setProjectSettingsFor(projectId);
      }, read(projectId)),
  };
}
