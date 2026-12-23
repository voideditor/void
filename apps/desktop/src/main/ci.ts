import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { glob } from "tinyglobby";
import { parse } from "yaml";
import type { CiConfig } from "../shared/types";
import { git } from "./git";

/** Where the repository is hosted: e.g. github.com and "owner/repo" (GitLab's can have groups in it). */
interface Remote {
  host: string;
  path: string;
}

/** A CI system: where its files go (from the repository's root), whether they name their pipeline (a top-level `name`), and where a file's runs are (on every branch). */
interface Kind {
  provider: string;
  files: string[];
  named?: true;
  runs?: (remote: Remote, file: string) => string | undefined;
}

const on = (host: string, url: (r: Remote) => string) => (r: Remote) => (r.host === host ? url(r) : undefined);
const actions = (r: Remote, file: string) => `https://${r.host}/${r.path}/actions?workflow=${encodeURIComponent(path.basename(file))}`;

const KINDS: Kind[] = [
  {
    provider: "GitHub Actions",
    files: [".github/workflows/*.{yml,yaml}"],
    named: true,
    runs: (r, file) => (r.host.includes("github") ? `https://${r.host}/${r.path}/actions/workflows/${path.basename(file)}` : undefined),
  },
  { provider: "GitLab CI", files: [".gitlab-ci.yml"], runs: (r) => (r.host.includes("gitlab") ? `https://${r.host}/${r.path}/-/pipelines` : undefined) },
  {
    provider: "CircleCI",
    files: [".circleci/config.{yml,yaml}"],
    runs: (r) => {
      const vcs = new Map([["github.com", "github"], ["bitbucket.org", "bitbucket"]]).get(r.host);
      return vcs && `https://app.circleci.com/pipelines/${vcs}/${r.path}`;
    },
  },
  {
    provider: "Azure Pipelines",
    files: ["azure-pipelines.{yml,yaml}", ".azure-pipelines/*.{yml,yaml}", ".azuredevops/*.{yml,yaml}"],
    // https://dev.azure.com/org/project/_git/repo, or ssh.dev.azure.com:v3/org/project/repo
    runs: (r) => {
      const paths: Partial<Record<string, string[]>> = { "dev.azure.com": r.path.split("/"), "ssh.dev.azure.com": r.path.startsWith("v3/") ? r.path.split("/").slice(1) : [] };
      const [org, project] = paths[r.host] ?? [];
      return org && project ? `https://dev.azure.com/${org}/${project}/_build` : undefined;
    },
  },
  { provider: "Bitbucket Pipelines", files: ["bitbucket-pipelines.yml"], runs: on("bitbucket.org", (r) => `https://bitbucket.org/${r.path}/pipelines`) },
  { provider: "Travis CI", files: [".travis.yml"], runs: on("github.com", (r) => `https://app.travis-ci.com/github/${r.path}`) },
  { provider: "Jenkins", files: ["Jenkinsfile"] },
  { provider: "Buildkite", files: [".buildkite/pipeline*.{yml,yaml,json}"] },
  { provider: "Gitea Actions", files: [".gitea/workflows/*.{yml,yaml}"], named: true, runs: actions },
  { provider: "Forgejo Actions", files: [".forgejo/workflows/*.{yml,yaml}"], named: true, runs: actions },
  { provider: "Drone", files: [".drone.{yml,yaml}"] },
  { provider: "Woodpecker CI", files: [".woodpecker.{yml,yaml}", ".woodpecker/*.{yml,yaml}"] },
  { provider: "Cirrus CI", files: [".cirrus.{yml,yaml,star}"], runs: on("github.com", (r) => `https://cirrus-ci.com/github/${r.path}`) },
  { provider: "AppVeyor", files: ["appveyor.yml", ".appveyor.yml"] },
  { provider: "Semaphore", files: [".semaphore/semaphore.{yml,yaml}"] },
  { provider: "Bitrise", files: ["bitrise.yml"] },
  { provider: "Codemagic", files: ["codemagic.{yaml,yml}"] },
  { provider: "Google Cloud Build", files: ["cloudbuild.{yaml,yml,json}"] },
  { provider: "AWS CodeBuild", files: ["buildspec.{yml,yaml}"] },
];

/**
 * Whether the folders a CI file's pattern names before it (".github/workflows") are folders in the worktree, none a link:
 * tinyglobby starts in them, reading through any (a cloned repository's link can lead anywhere: onto another computer,
 * which a Mac mounts and Windows sends the user's login to). Each looked at, not followed.
 */
async function inFolders(worktree: string, pattern: string): Promise<boolean> {
  let at = worktree;
  for (const name of pattern.split("/").slice(0, -1)) {
    // A wildcard: tinyglobby starts above it, and follows no link below.
    if (/[*?[\]{}()!\\]/.test(name)) break;
    at = path.join(at, name);
    if (!(await lstat(at).then((info) => info.isDirectory(), () => false))) return false;
  }
  return true;
}

/** The CI files in the worktree, each with a link to its pipeline's runs where the remote tells where they are. */
export async function ciConfigs(worktree: string): Promise<CiConfig[]> {
  const remote = await remoteOf(worktree);
  const found = await Promise.all(
    KINDS.map(async (kind) => {
      const patterns = (await Promise.all(kind.files.map(async (pattern) => ((await inFolders(worktree, pattern)) ? [pattern] : [])))).flat();
      const files = patterns.length ? (await glob(patterns, { cwd: worktree, dot: true, onlyFiles: true, followSymbolicLinks: false })).sort() : [];
      return Promise.all(
        files.map(async (file): Promise<CiConfig> => {
          const url = remote && kind.runs?.(remote, file);
          const name = (kind.named && (await pipelineName(path.join(worktree, file)))) || path.basename(file);
          return { provider: kind.provider, name, path: file, ...(url && { url }) };
        }),
      );
    }),
  );
  return found.flat();
}

/** A workflow file's `name`, if it's YAML with one. */
async function pipelineName(file: string): Promise<string | null> {
  const text = await readFile(file, "utf8").catch(() => "");
  try {
    const doc: unknown = text.length > 512 * 1024 ? null : parse(text);
    const name = doc && typeof doc === "object" && "name" in doc ? doc.name : null;
    return typeof name === "string" && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

/** origin's host and repository path (else the first remote's), from an https, ssh or scp-like (git@host:owner/repo) URL. */
async function remoteOf(worktree: string): Promise<Remote | null> {
  const names = (await git(worktree, "remote").catch(() => "")).split("\n").filter(Boolean);
  const name = names.includes("origin") ? "origin" : names[0];
  const url = name ? (await git(worktree, "remote", "get-url", name).catch(() => "")).trim() : "";
  const clean = (p: string) => p.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  const [, host, where] = /^(?:[^@/]+@)?([^:/]+):(?!\/)(.+)$/.exec(url) ?? [];
  if (host && where && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return { host, path: clean(where) };
  const parsed = URL.parse(url);
  return parsed?.hostname && clean(parsed.pathname) ? { host: parsed.hostname, path: clean(parsed.pathname) } : null;
}
