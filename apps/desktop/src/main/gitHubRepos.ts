import { exec, GIT_MS, timedOut } from "./children";
import { store } from "./data";
import type { StoredProject } from "./store";

// The GitHub repository of each folder here, as the team's cloud names it (cloudSync.ts sends tasks to it by it), asked of git
// once a folder.

const repos = new Map<string, Promise<string | null>>();

/** As the cloud names it: github.com/owner/name, lowercase. */
export function repoOf(folder: string, refresh = false): Promise<string | null> {
  if (refresh) repos.delete(folder);
  const found =
    repos.get(folder) ??
    exec("git", ["remote", "get-url", "origin"], { cwd: folder, timeout: GIT_MS }).then(({ stdout }) => {
      const match = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(stdout.trim());
      return match ? `github.com/${match[1]}/${match[2]}`.toLowerCase() : null;
    }, (err: unknown) => {
      if (!timedOut(err)) return null;
      // Not known, so asked again next time: taken for none, its shared tasks would be off the team (cloudSync.ts takeDown).
      repos.delete(folder);
      throw err;
    });
  repos.set(folder, found);
  return found;
}

/** Disconnecting a local checkout must not take the project's shared tasks off the team. */
export const projectRepo = (project: StoredProject): Promise<string | null> =>
  project.path ? repoOf(project.path) : Promise.resolve(project.detachedRepo ?? null);

/** The projects here with a repository on GitHub. */
export async function gitHubProjects() {
  const found = [];
  for (const project of await store.projects()) {
    const repo = project.removedAt ? null : await projectRepo(project);
    if (repo) found.push({ project, repo });
  }
  return found;
}
