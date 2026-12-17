import type { NewProjectKind } from "../shared/types";
import { api } from "./api";
import { draftKey, moveDraft } from "./newChatDrafts";
import { addProject, queryClient, stateKey } from "./queries";
import type { Box, Shell } from "./shell";
import { projectTarget } from "./target";
import { report } from "./ui/ErrorPopups";

/**
 * A project made or a folder added (`make`, its ID once it's there; null, not): its row and its page at once, its name over it,
 * quiet while it's made (its folder and GitHub repository, or the folder read); then its board, what the box it was asked from
 * had (`from`: its words and files) going with it. Not made, back where it was.
 */
export function makeProject(s: Shell, name: string, make: () => Promise<string | null>, from?: Box) {
  const key = `project:${Date.now()}:${Math.random()}`;
  const before = s.view;
  s.setMakingProjects((all) => [...all, { key, name }]);
  s.setView({ kind: "making-project", key });
  const done = (projectId: string | null) => {
    s.setMakingProjects((all) => all.filter((p) => p.key !== key));
    const shown = s.viewNow.current;
    if (shown.kind !== "making-project" || shown.key !== key) return;
    if (projectId === null) return s.setView(before);
    const to = projectTarget(projectId);
    if (from) {
      moveDraft(draftKey(from.target), draftKey(to));
      s.markBox(from.target, false);
    }
    s.startNew(to, null, from?.files);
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

/** A folder added as a project (`path`, else one the user picks first): its page at once, as a project made's, its folder's name over it. */
export async function addFolder(s: Shell, path: string | undefined, from?: Box) {
  const folder = path ?? (await api.pickFolder());
  if (folder) makeProject(s, folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder, () => addProject(folder), from);
}
