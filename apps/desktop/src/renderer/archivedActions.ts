import { api } from "./api";
import { lightDeleteOf } from "./ui/light";
import { putState, queryClient } from "./queries";
import { readSettings, whenSettingsRead } from "./SettingsModal";
import { readProjectSettings } from "./settings/ProjectSettings";
import { askToShare } from "./ShareTeamDialog";
import type { Shell } from "./shell";
import { report } from "./ui/ErrorPopups";

/** Settings' Delete all: ask once, then delete sessions in sequence so the last user of a shared worktree removes it. */
export function archivedActions(s: Shell) {
  const asked = (what: string, n: number, gone: string) =>
    s.confirm({ title: `Delete ${n === 1 ? `1 ${what}` : `${n} ${what}s`}?`, description: `Deletes ${gone}. Can’t be undone.`, action: "Delete all", danger: true });
  return {
    removeAll: (threadIds: string[]) => {
      if (!threadIds.length) return;
      void (async () => {
        const agents = s.state.closedBackgroundAgents.some((t) => threadIds.includes(t.id));
        const chats = threadIds.length === 1 ? "the chat" : "the chats";
        const gone = agents ? `${chats} and any dedicated background agent worktrees and local branches` : chats;
        if (!(await asked("archived sidebar item", threadIds.length, gone))) return;
        for (const id of threadIds) putState(await api.deleteThread(id));
      })().catch(report);
    },
    deleteSessions: (ids: string[]) => {
      if (!ids.length) return;
      void (async () => {
        const chats = `${ids.length === 1 ? "its" : "their"} chats, including closed side chats and background agents`;
        if (!(await asked("archived session", ids.length, `${chats}, and unshared Void worktrees with their local branches and uncommitted changes`))) return;
        for (const id of ids) putState(await api.deleteSession(id));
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
 * A project's own settings, from its menus (the sidebar's, its board's), alone: no Settings under them (opened with it,
 * Settings took the focus and clicks, and its Team showed a frame first), so Back goes back to where the user was (the user's
 * call, Dec 31: "project settings, that should link you to the project settings ... it shouldn't link you to this page"; it
 * lit the project's row in Settings › Team till then). Project settings opens them at their top; Delete project…, at their
 * end, Delete project lit there (the user's call, Dec 20: delete is "in that project's settings and at the bottom").
 */
export function projectPageActions(s: Shell) {
  // Read the project's environment variable names and skills first, so its settings open whole.
  const read = (projectId: string) => {
    const project = s.state.projects.find((p) => p.id === projectId);
    return project ? readProjectSettings(queryClient, project, s.state.cloud) : undefined;
  };
  const show = (projectId: string, deleting: boolean) =>
    whenSettingsRead(() => {
      s.setInviting(false);
      if (deleting) lightDeleteOf(projectId);
      s.setProjectSettingsFor(projectId);
    }, read(projectId));
  return {
    /**
     * Either reached (pointed at, or come to by the keyboard): all it waits on as it's picked, read now. Its menu shuts the
     * moment it's picked, so its settings must be there in that frame: read only then, they came a frame or more after
     * (slower Macs, CI's), the menu gone and nothing in its place meanwhile.
     */
    reachProjectSettings: (projectId: string) => void Promise.allSettled([readSettings(), read(projectId)]),
    showProjectInSettings: (projectId: string) => show(projectId, false),
    showProjectDelete: (projectId: string) => show(projectId, true),
  };
}
