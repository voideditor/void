import { reply } from "./billing-store";
import { asked, failed, notFound, notInstalled, onGitHub, quietly, timeLimit, unavailable, type GitHub, type Reviewed } from "./pr-bot-comment";

// A PR bot's review as a check on the commit it's of, by the bot's name, as Void's GitHub App: going, then how it came out. Asked as the
// review begins and as it ends, by whoever's Mac runs it. How it stands is read from its row, never from the request.

/**
 * A row's status as GitHub's conclusion. One still going has none; one that ended with no verdict is no pass (neutral counts as one). One that
 * passed with a warning (Mathew's call, Dec 31) is neutral, so it never blocks a merge, its title starting with WARNING.
 */
const CONCLUSIONS: Partial<Record<string, string>> = { passed: "success", failed: "failure", canceled: "cancelled", none: "failure" };
/** What a warning's words start with on GitHub, its check's or (from the person's own account) its status's: apps/desktop's shared/reviewRuns.ts WARNING. */
const WARNING = "Warning: ";
const WORDS: Partial<Record<string, string>> = { running: "Reviewing", canceled: "Canceled", none: "No verdict" };
/** Its page's words, with no comment to link. */
const NO_COMMENT: Partial<Record<string, string>> = {
  running: "This PR bot is reviewing the commit.", canceled: "The review was stopped before it ended.", none: "The review ended without a verdict.",
};
const TITLE_LIMIT = 250;

interface Run { id: number; external_id: string | null; app: { id: number } | null }

/** What the check says, by its review's row. */
export function checkBody(review: string, row: Reviewed) {
  const warned = row.status === "passed" && row.warned === true;
  const conclusion = warned ? "neutral" : CONCLUSIONS[row.status];
  const said = `${warned ? WARNING : ""}${quietly((row.summary?.trim() || WORDS[row.status]) ?? "Reviewed").replace(/\s+/g, " ")}`;
  const title = said.length > TITLE_LIMIT ? `${said.slice(0, TITLE_LIMIT - 1).replace(/\p{Surrogate}$/u, "")}…` : said;
  const link = row.comment_url ?? row.pr_url;
  return {
    name: row.bot?.name ?? "PR bot",
    external_id: review,
    ...(link && { details_url: link }),
    ...(conclusion ? { status: "completed", conclusion } : { status: "in_progress" }),
    output: { title, summary: row.comment_url ? `[Full review](${row.comment_url})` : NO_COMMENT[row.status] ?? "This review has no comment on the pull request." },
  };
}

/** The review's own check on the commit, if it's there: its first call's, asked again. Another review of the commit has its own. */
async function existing(github: GitHub, path: string, appId: string, sha: string, review: string) {
  const { status, data } = await github<{ check_runs: Run[] }>("GET", `${path}/commits/${sha}/check-runs?app_id=${appId}&filter=all&per_page=100`);
  if (!data) throw status === 403 ? notInstalled() : status === 404 || status === 422 ? notFound("This commit isn’t in the project’s repository.") : unavailable();
  return data.check_runs.find((run) => run.external_id === review && String(run.app?.id) === appId);
}

export async function postPrBotCheck(request: Request) {
  try {
    const signal = timeLimit();
    const { db, review, target } = await asked(request, signal);
    const row = await db.review(review);
    if (!row) throw notFound("This review is gone.");
    const { app, repo, github } = await onGitHub(target, signal, "checks");
    const before = await existing(github, repo.path, app.id, row.head_sha, review);
    const body = checkBody(review, row);
    const { status, data } = before
      ? await github<Run>("PATCH", `${repo.path}/check-runs/${before.id}`, body)
      : await github<Run>("POST", `${repo.path}/check-runs`, { ...body, head_sha: row.head_sha });
    if (status === 403) throw notInstalled();
    if (!data) throw unavailable();
    return reply({ id: data.id });
  } catch (error) {
    return failed(error, "check");
  }
}
