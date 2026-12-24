import type { GitHub } from "./github";
import { errorText, log } from "./log";
import type { ReviewerMatch } from "./types";

/** A person's permissions on a repository, as GitHub gives them, that read it: all but none. */
const READ = new Set(["read", "triage", "write", "maintain", "admin"]);

/**
 * The PR reviewers whose people can all read the repository: each of a reviewer's readers (its project's creator, its last editor) has a
 * verified GitHub account whose permission on the repository is read or more. A reviewer with none, with one who has no verified
 * account, or with one whose permission is none, unknown to GitHub (404) or couldn't be had, is left out. Each login's asked
 * about once.
 */
export async function readableReviewers(reviewers: ReviewerMatch[], github: () => Promise<Pick<GitHub, "permission">>, where: { repo: string; pr: number }): Promise<ReviewerMatch[]> {
  const answers = new Map<string, Promise<boolean>>();
  const reads = (login: string, id: number): Promise<boolean> => {
    // GitHub's logins are the same whatever their case.
    const key = `${login.toLowerCase()}:${id}`;
    let answer = answers.get(key);
    if (!answer) {
      answer = (async () => READ.has(await (await github()).permission(where.repo, login, id)))().catch((error) => {
        log("couldn’t check a reader’s access", { ...where, login, error: errorText(error) });
        return false;
      });
      answers.set(key, answer);
    }
    return answer;
  };
  const read = await Promise.all(
    reviewers.map(async (reviewer) => {
      const readers: unknown[] = Array.isArray(reviewer.readers) ? reviewer.readers : [];
      const logins = readers.filter((login): login is string => typeof login === "string" && login !== "");
      const ids = reviewer.reader_ids;
      if (logins.length !== 2 || readers.length !== 2 || !Array.isArray(ids) || ids.length !== 2 || !ids.every(Number.isSafeInteger)) return false;
      return (await Promise.all(logins.map((login, i) => reads(login, ids[i]!)))).every(Boolean);
    }),
  );
  return reviewers.filter((reviewer, i) => {
    if (!read[i]) log("no run for a PR reviewer: its people can’t all read the repository", { ...where, reviewer: reviewer.bot_id, project: reviewer.project_id, readers: reviewer.readers });
    return read[i];
  });
}
