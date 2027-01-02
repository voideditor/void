import { setTimeout as sleep } from "node:timers/promises";
import { exec } from "./children";
import { failing, git, listWorktrees, symbolicRef } from "./git";

/** A repository's branches, here and on origin, and where new work on one starts (docs/design.md, Where work starts). */

/** The repository's branches and origin's, each's commit, by its full ref: one call tells which branches origin has as they are here. */
export async function branchRefs(repo: string): Promise<Map<string, string>> {
  const out = await git(repo, "for-each-ref", "--format=%(objectname) %(refname)", "refs/heads/", "refs/remotes/origin/").catch(() => "");
  return new Map(
    out.split("\n").flatMap((line): [string, string][] => {
      const [sha = "", ref = ""] = line.split(" ");
      return sha && ref ? [[ref, sha]] : [];
    }),
  );
}

/** The repository's own default branch: origin's HEAD, else the branch of its own checkout. */
export async function repoDefaultBranch(repo: string): Promise<string | null> {
  const remoteHead = await symbolicRef(repo, "refs/remotes/origin/HEAD");
  if (remoteHead) return remoteHead.replace(/^origin\//, "");
  return (await listWorktrees(repo).catch(() => [])).find((w) => w.isMain)?.branch ?? null;
}

/** Local and fetched branches. The board already has a row for each checked-out branch. */
export async function intoBranches(repo: string): Promise<{ branches: string[]; repoDefault: string | null }> {
  const [repoDefault, refs] = await Promise.all([repoDefaultBranch(repo), branchRefs(repo)]);
  const names = [...refs.keys()].map((ref) => ref.replace(/^refs\/(heads|remotes\/origin)\//, ""));
  const rest = [...new Set(names)].filter((name) => name !== "HEAD" && name !== repoDefault).sort((a, b) => a.localeCompare(b));
  return { branches: repoDefault ? [repoDefault, ...rest] : rest, repoDefault };
}

export const gitOrigin = (cwd: string, ...args: string[]) => exec("git", args, {
  cwd, timeout: 20_000, maxBuffer: 256 * 1024 * 1024,
  env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never", SSH_ASKPASS_REQUIRE: "never" },
});

/** Ask for names only when the picker opens. No origin or offline: the local list already includes fetched branches. */
export async function originBranches(repo: string): Promise<string[]> {
  const out = await gitOrigin(repo, "ls-remote", "--heads", "origin").then(({ stdout }) => stdout, () => "");
  return out.split("\n").map((line) => line.split("\trefs/heads/")[1]).filter((name): name is string => !!name && name !== "HEAD");
}

/** The full hash at this exact ref, never a tag or revision matched by Git's shorthand rules; "", none. An error if git's stuck: it may be there. */
const refHash = (repo: string, ref: string): Promise<string> => git(repo, "show-ref", "--verify", "--hash", ref).then((out) => out.trim(), failing(""));

/** Origin's newest of a branch, fetched (its refs/remotes/origin one), even in a single-branch clone. False, it couldn't be. */
export const fetchBranch = (repo: string, branch: string): Promise<boolean> =>
  gitOrigin(repo, "fetch", "--no-tags", "--no-prune", "--no-recurse-submodules", "--no-write-fetch-head", "--refmap=", "origin", `refs/heads/${branch}:refs/remotes/origin/${branch}`).then(() => true, () => false);

/** Whether origin, asked, has no branch by that name: what's here of it is as it was before it went. */
export const goneFromOrigin = (repo: string, branch: string): Promise<boolean> =>
  gitOrigin(repo, "ls-remote", "--heads", "origin", `refs/heads/${branch}`).then(({ stdout }) => !stdout.trim(), () => false);

/** As long as a new session waits on origin, with a copy of its branch here to start from. The fetch goes on, for the next one. */
const WAIT_MS = 5000;

/** Those being fetched for new sessions, and how long each is waited for: started together, they wait on one fetch, not on each other's lock. */
const fetching = new Map<string, { fetched: Promise<boolean>; wait: Promise<unknown> }>();
function fetchForNew(repo: string, branch: string) {
  const key = `${repo}\0${branch}`;
  const going = fetching.get(key);
  if (going) return going;
  const fetched = fetchBranch(repo, branch).finally(() => fetching.delete(key));
  const started = { fetched, wait: Promise.race([fetched, sleep(WAIT_MS)]) };
  fetching.set(key, started);
  return started;
}

/**
 * A branch's newest commit, where new work on it starts: origin's, asked for now. The project's folder has a copy of its own,
 * which moves only as someone pulls there, so sessions made off that began days behind (69 of 75, Dec 21 to 25). The copy's is
 * the one while it has commits origin doesn't, or there's nothing newer to be had: no origin, offline, or it's slow.
 */
export async function newestOf(repo: string, branch: string): Promise<string> {
  // Check the full ref: check-ref-format --branch would expand a previous checkout like @{-1}.
  const valid = typeof branch === "string" && branch !== "HEAD" && !branch.startsWith("-") && (await git(repo, "check-ref-format", `refs/heads/${branch}`).then(() => true, failing(false)));
  if (!valid) throw new Error("Choose a valid Git branch.");
  const theirs = () => refHash(repo, `refs/remotes/origin/${branch}`);
  const here = await refHash(repo, `refs/heads/${branch}`);
  const { fetched, wait } = fetchForNew(repo, branch);
  if (!here) {
    const there = (await fetched) || !(await goneFromOrigin(repo, branch)) ? await theirs() : "";
    if (!there) throw new Error(`Couldn’t fetch ${branch} from origin. Check your connection and that the branch still exists.`);
    return there;
  }
  await wait;
  const there = await theirs();
  const onlyBehind = !!there && (await git(repo, "merge-base", "--is-ancestor", here, there).then(() => true, failing(false)));
  return onlyBehind ? there : here;
}
