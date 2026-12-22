import type { AppState, NewProjectKind } from "../shared/types";
import { api } from "./api";
import { boardKey, moveDraft, shownTeam } from "./composerDrafts";
import { addProject, queryClient, stateKey } from "./queries";
import type { Box, Shell } from "./shell";
import { boardTarget } from "./target";
import { report } from "./ui/ErrorPopups";

/**
 * A project made or a folder added (`make`, its ID once it's there; null, not): its row and its page at once, its name over it,
 * quiet while it's made (its folder and GitHub repository, or the folder read); then its board, what the box it was asked from
 * had (`from`: its words and files) going with it. Not made, back where it was.
 */
export function makeProject(s: Shell, name: string, make: () => Promise<string | null>, from?: Box) {
  const key = `project:${Date.now()}:${Math.random()}`;
  const before = s.view;
  // The box it's asked from is this team's, and so is the project: its draft goes with it there, whichever team's shown once it's made.
  const team = shownTeam();
  s.setMakingProjects((all) => [...all, { key, name }]);
  s.setView({ kind: "making-project", key });
  const done = (projectId: string | null) => {
    s.setMakingProjects((all) => all.filter((p) => p.key !== key));
    const shown = s.viewNow.current;
    if (shown.kind !== "making-project" || shown.key !== key) return;
    if (projectId === null) return s.setView(before);
    const to = boardTarget(queryClient.getQueryData<AppState>(stateKey)?.projects ?? s.state.projects, projectId);
    if (from) {
      moveDraft(boardKey(from.target, team), boardKey(to, team));
      s.markBox(from.target, false);
    }
    s.startNew(to);
  };
  void make().then(done, (err: unknown) => {
    done(null);
    report(err);
  });
}

/** A new project: its folder made, and (`how` says) its private repository on GitHub; one whose first push failed, said. */
export const created = (name: string, how: NewProjectKind) => () =>
  api.createProject(name, how).then(({ state: next, projectId, error }) => {
    queryClient.setQueryData(stateKey, next);
    if (error) report(new Error(error));
    return projectId;
  });

/** Suggested folders need confirmation before opening a board or moving its draft. The native picker has its own confirmation. */
export async function addFolder(s: Shell, path: string | undefined, from?: Box) {
  const folder = path ?? (await api.pickFolder());
  if (!folder) return;
  const name = folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;
  if (!path) return makeProject(s, name, () => addProject(folder), from);

  const { currentTeam, me, teams } = s.state.cloud;
  const team = teams.find((t) => t.id === currentTeam);
  if (currentTeam && !team) throw new Error("The team changed. Try again.");
  const description = team
    ? `This will add ${name} as a new project on ${team.name}.`
    : `Void will create a project on this computer using the folder “${folder}”.`;
  if (!(await s.confirm({ title: `Add “${name}” as a project?`, description, action: "Add project" }))) return;

  const current = queryClient.getQueryData<AppState>(stateKey)?.cloud;
  if (!current || current.currentTeam !== currentTeam || current.me?.id !== me?.id) throw new Error("The account or team changed. Try again.");
  makeProject(s, name, () => addProject(folder, { teamId: currentTeam, userId: me?.id ?? null }), from);
}
