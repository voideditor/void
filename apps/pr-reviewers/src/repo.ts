/**
 * A repository as Void keeps it (projects.repo): its git remote's host and path, lowercase, with no scheme, user, port or
 * .git, as "github.com/owner/name". The app keeps a project's so, and the runner finds a pull request's projects by it. A page of
 * a GitHub repository (…/pull/12, as copied from the browser) is the repository. Null for what isn't a remote.
 */
export function normalizeRepo(remote: string): string | null {
  const text = remote.trim();
  let host: string;
  let path: string;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      return null;
    }
    host = url.hostname;
    path = url.pathname;
  } else {
    // git@github.com:owner/name.git, as ssh and scp write it; else github.com/owner/name
    const scp = /^(?:[^@/\s]+@)?([^:/\s]+):([^\\]+)$/.exec(text);
    const slash = text.indexOf("/");
    if (scp) [, host, path] = scp;
    else if (slash > 0) [host, path] = [text.slice(0, slash), text.slice(slash)];
    else return null;
  }
  host = host.toLowerCase().replace(/^www\./, "");
  let parts = path.split("/").filter(Boolean);
  if (parts.length) parts[parts.length - 1] = parts[parts.length - 1].replace(/\.git$/i, "");
  if (host === "github.com") parts = parts.slice(0, 2);
  const repo = `${host}/${parts.join("/")}`.toLowerCase();
  // As the database checks it (projects.repo).
  return /^[a-z0-9.-]+(\/[a-z0-9._-]+){2,}$/.test(repo) && !repo.endsWith(".git") ? repo : null;
}

/** The API's path for a repository kept as "github.com/owner/name": "/repos/owner/name". */
export function repoPath(repo: string): string {
  return `/repos/${repo.split("/").slice(1).join("/")}`;
}
