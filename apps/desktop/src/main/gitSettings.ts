import type { AppState, GitPermissions, GitScope } from "../shared/types";
import { ok } from "./account";
import { cloudSession, projectsChanged } from "./cloud";
import { oneAtATime } from "./layout";
import { loadState } from "./state";
import { readTeamProjects, rowOf } from "./teamProjects";

const writing = oneAtATime();
const changed = "The account or project changed. Reopen project settings.";

/** Verify the team and project shown at the time of the edit. The RPC checks ownership again at write time. */
export const saveTeamGit = (projectId: string, scope: GitScope, change: Partial<GitPermissions>): Promise<AppState> =>
  writing(async () => {
    const s = cloudSession();
    if (!s) throw new Error("Connect to Void to save your team’s GitHub instructions.");
    if (s.me.id !== scope.userId || s.current !== scope.teamId) throw new Error(changed);
    if (!s.teams.some((t) => t.id === scope.teamId && t.role === "owner")) throw new Error("Only team owners can change shared GitHub instructions.");
    const { row } = await rowOf(scope.teamId, projectId);
    if (s !== cloudSession() || s.current !== scope.teamId || !row || row.id !== scope.projectId) throw new Error(changed);
    ok(await s.client.rpc("set_project_git_instruction", { p_project_id: row.id, p_patch: change }));
    if (s !== cloudSession() || s.current !== scope.teamId) throw new Error(changed);
    await readTeamProjects(s);
    await projectsChanged();
    return loadState();
  });
