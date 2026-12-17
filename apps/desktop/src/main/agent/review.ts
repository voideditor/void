import type { ToolSet } from "ai";
import { z } from "zod";
import { commitDiff } from "../status";
import { tool, type ReviewAccess } from "./context";

/** How much of a commit's changes commit_diff gives at once: past it, they're cut short (fewer files at a time, then). */
const DIFF_SHOWN = 60_000;

/** A reviewer has the regular worktree tools plus its diff and verdict. */
export function reviewerTools(review: ReviewAccess): ToolSet {
  return {
    commit_diff: commitDiffTool(review.cwd, review.commit.sha),
    finish_review: tool({
      description: "End your review with your verdict, once: pass if the commit does what your instructions ask (though you'd have done it differently); fail for what's wrong or missing, saying what and why.",
      inputSchema: z.object({
        verdict: z.enum(["pass", "fail"]),
        summary: z.string().min(1).describe("What you found, in a line"),
        critique: z.string().optional().describe("For a fail: what's wrong, where, and what to do, in full"),
      }),
      execute: async ({ verdict, summary, critique }) => {
        if (verdict === "pass") {
          await review.record({ state: "passed", summary });
          return "Recorded: it passes.";
        }
        await review.record({ state: "failed", summary, ...(critique ? { critique } : {}) });
        return "Recorded: it fails.";
      },
    }),
  };
}

/** A PR reviewer's look at its commit's changes, as git diffs it against its parent: all of them, or some files'. */
function commitDiffTool(worktree: string, sha: string) {
  return tool({
    description: `The commit's changes: its diff against its parent, of the files given (paths in the worktree; a folder, its files), else of every file it changed. Past ${DIFF_SHOWN.toLocaleString("en-US")} characters it's cut short: ask for fewer files at a time.`,
    inputSchema: z.object({ paths: z.array(z.string()).optional().describe("The files (or folders) whose changes to show; none, all of them") }),
    execute: async ({ paths }) => {
      const diff = await commitDiff(worktree, sha, paths ?? []);
      if (!diff.trim()) return paths?.length ? "The commit didn't change those." : "The commit changed no file.";
      return diff.length > DIFF_SHOWN ? `${diff.slice(0, DIFF_SHOWN)}\n… (cut short: ask for fewer files at a time)` : diff;
    },
  });
}

/** A PR reviewer's: its instructions are what it checks, of one commit, in a worktree checked out at it. */
export const reviewerPrompt = ({ cwd, commit, instructions }: ReviewAccess): string[] => [
  `You are a review bot in Void, a PR reviewer. Your worktree (${cwd}) is checked out at ${commit.sha.slice(0, 7)} (“${commit.subject}”). Use commit_diff to inspect its changes.`,
  `What to check:\n\n${instructions || "Check the changes for regressions."}`,
  "Run the relevant tests in this worktree. Use the shell, browser, or other tools as needed. Run tests in the foreground or use check_background to wait for results before your verdict. Stop any servers you start. Do not edit files, change tests, fix issues, commit, push, or open a PR. Leave fixes to the Swarm Manager.",
  "Report what you actually ran and the results. Pass if the requested checks succeed, even if you would have written the code differently. If a check fails or you cannot complete it, fail and explain exactly what failed or blocked you. End with finish_review.",
];
