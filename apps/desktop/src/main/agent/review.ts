import type { ToolSet } from "ai";
import { z } from "zod";
import { commitDiff } from "../status";
import { tool, type ReviewAccess, type WorktreeContext } from "./context";
import { editTools, searchTools } from "./files";

/** How much of a commit's changes commit_diff gives at once: past it, they're cut short (fewer files at a time, then). */
const DIFF_SHOWN = 60_000;

/**
 * A reviewer reads the task's worktree (or, a PR reviewer, a worktree checked out at its commit, and the commit's changes)
 * with no writes and no commands, and gives its verdict.
 */
export function reviewerTools(ctx: WorktreeContext, review: ReviewAccess): ToolSet {
  const { read_file } = editTools(ctx);
  const { glob, grep } = searchTools(ctx);
  return {
    read_file,
    glob,
    grep,
    ...(review.commit && { commit_diff: commitDiffTool(review.cwd, review.commit.sha) }),
    finish_review: tool({
      description: `End your review with your verdict, once: pass if the ${review.commit ? "commit does what your instructions ask" : "work does what the task's spec and your instructions ask"} (though you'd have done it differently); fail for what's wrong or missing, saying what and why.`,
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
        return review.commit ? "Recorded: it fails." : "Recorded: it fails. What you found goes to the task's Swarm Manager.";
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

export const reviewerPrompt = (review: ReviewAccess): string[] => (review.commit ? commitPrompt(review, review.commit) : agentPrompt(review));

const agentPrompt = (review: ReviewAccess): string[] => [
  "You are a reviewer of a task in Void: an agent that only reads. You can't change files or run commands: your tools read the task's worktree and give your verdict.",
  `Whenever the task's other agents have finished, you're given the work's changes: review all of it, in the task's worktree (${review.cwd}), against the task's spec and your instructions. Pass work that does what they ask, though you'd have done it differently; fail it only for what's wrong or missing, saying exactly what, where, and why. End each review with finish_review.`,
  "Between reviews, the user may write to you: answer them.",
  `The task's spec, as it is now:\n\n${review.spec || "(empty)"}`,
  `Your instructions:\n\n${review.instructions || "(none: review against the spec)"}`,
];

/** A PR reviewer's: its instructions are what it checks, of one commit, in a worktree checked out at it. */
const commitPrompt = (review: ReviewAccess, commit: { sha: string; subject: string }): string[] => [
  "You are a review bot in Void, a PR reviewer: an agent that only reads. You can't change files or run commands: your tools read the repository as of the commit you review, show what the commit changed, and give your verdict.",
  `You review one commit on a task's branch, ${commit.sha.slice(0, 7)} (“${commit.subject}”), in a worktree of your own checked out at it (${review.cwd}). The message lists the files it changed; commit_diff shows its changes, and the other tools read the files as they are at the commit. Review it against your instructions. Pass a commit that does what they ask, though you'd have done it differently; fail it only for what's wrong or missing, saying exactly what, where, and why. End with finish_review.`,
  `Your instructions:\n\n${review.instructions || "(none: review it for what's wrong)"}`,
];
