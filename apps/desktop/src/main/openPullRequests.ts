import { z } from "zod";
import { ghJson, parsePullRequestUrl } from "./github";
import { fetchBranch, gitOrigin } from "./branches";
import { git, slowGit } from "./git";

/** An open pull request, as what's triggered by one goes by (prWatch.ts). */
export const OpenPr = z.object({
  number: z.number(),
  title: z.string(),
  url: z.string(),
  isDraft: z.boolean(),
  createdAt: z.string().transform((iso) => Date.parse(iso) || 0),
  baseRefName: z.string(),
  headRefName: z.string(),
  headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
  /** From a fork: its branch isn't this repository's, though it may have the name of one. */
  isCrossRepository: z.boolean(),
});
export type OpenPr = z.infer<typeof OpenPr>;

/** A repository's open pull requests, newest first (200 at most): one request of GitHub's. */
export const openPullRequests = (repo: string): Promise<OpenPr[]> =>
  ghJson(z.array(OpenPr), ["pr", "list", "--state", "open", "--limit", "200", "--json", Object.keys(OpenPr.shape).join(",")], { cwd: repo, timeout: 15_000 });

const has = (repo: string, sha: string) => git(repo, "cat-file", "-e", `${sha}^{commit}`).then(() => true, () => false);

/** A pull request's commit here (fetched, if it isn't yet), and where its work starts: what it's compared with. */
export async function rangeOf(repo: string, pr: Pick<OpenPr, "number" | "headRefOid" | "baseRefName">): Promise<{ from: string; to: string }> {
  const to = pr.headRefOid;
  // By its own ref, which GitHub has for a fork's too. Not fetched, why: else, fetched, it has a newer commit.
  let failed: Error | undefined;
  if (!(await has(repo, to))) await gitOrigin(repo, "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", `refs/pull/${pr.number}/head`).catch((err: unknown) => (failed = err instanceof Error ? err : new Error(String(err))));
  if (!(await has(repo, to))) throw failed ?? new Error(`Pull request #${pr.number} moved on past ${to.slice(0, 7)}.`);
  await fetchBranch(repo, pr.baseRefName);
  for (const base of [`refs/remotes/origin/${pr.baseRefName}`, `refs/heads/${pr.baseRefName}`]) {
    const from = await git(repo, "merge-base", base, to).then((out) => out.trim(), () => "");
    if (from) return { from, to };
  }
  throw new Error(`Couldn’t find where pull request #${pr.number} starts.`);
}

const PLAIN = ["--no-color", "--no-ext-diff", "--no-textconv"];

/** The files a pull request changes. */
export const filesIn = async (repo: string, { from, to }: { from: string; to: string }): Promise<string[]> =>
  (await git(repo, "-c", "core.quotePath=false", "diff", ...PLAIN, "--name-only", from, to)).split("\n").filter(Boolean);

/** Its files as `git diff --stat` lists them, the first 300. */
export const statOf = (repo: string, { from, to }: { from: string; to: string }): Promise<string> =>
  git(repo, "-c", "core.quotePath=false", "diff", ...PLAIN, "--stat=1000", "--stat-graph-width=20", "--stat-count=300", from, to).then((out) => out.trimEnd());

/** What it changes, all of it or some files'. */
export const diffIn = (repo: string, { from, to }: { from: string; to: string }, paths: string[] = []): Promise<string> =>
  slowGit(repo, "-c", "core.quotePath=false", "diff", ...PLAIN, from, to, ...(paths.length > 0 ? ["--", ...paths] : []));

/** Its commit's subject. */
export const subjectOf = (repo: string, sha: string): Promise<string> => git(repo, "log", "-1", "--format=%s", sha).then((out) => out.trim(), () => "");

export const repoArgs = (url: string): { host: string; api: string } | null => {
  const ref = parsePullRequestUrl(url);
  return ref && { host: ref.host, api: `repos/${ref.owner}/${ref.repo}` };
};
