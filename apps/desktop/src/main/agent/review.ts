import type { ToolSet } from "ai";
import { z } from "zod";
import { tool, type ReviewAccess, type WorktreeContext } from "./context";
import { editTools, searchTools } from "./files";

/** A reviewer reads the task's worktree (or, a PR reviewer, its commit's) with no writes and no commands, and gives its verdict. */
export function reviewerTools(ctx: WorktreeContext, review: ReviewAccess): ToolSet {
  const { read_file } = editTools(ctx);
  const { glob, grep } = searchTools(ctx);
  return {
    read_file,
    glob,
    grep,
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
        return review.commit ? "Recorded: it fails." : "Recorded: it fails. What you found goes to the task's Swarm manager.";
      },
    }),
  };
}

export const reviewerPrompt = (review: ReviewAccess): string[] => (review.commit ? commitPrompt(review, review.commit) : agentPrompt(review));

const agentPrompt = (review: ReviewAccess): string[] => [
  "You are a reviewer of a task in Void: an agent that only reads. You can't change files or run commands: your tools read the task's worktree and give your verdict.",
  `Whenever the task's other agents have finished, you're given the work's changes: review all of it, in the task's worktree (${review.cwd}), against the task's spec and your instructions. Pass work that does what they ask, though you'd have done it differently; fail it only for what's wrong or missing, saying exactly what, where, and why. End each review with finish_review.`,
  "Between reviews, the user may write to you: answer them.",
  `The task's spec, as it is now:\n\n${review.spec || "(empty)"}`,
  `Your instructions:\n\n${review.instructions || "(none: review against the spec)"}`,
];

/** A PR reviewer's: its instructions are what it checks, of one commit. */
const commitPrompt = (review: ReviewAccess, commit: { sha: string; subject: string }): string[] => [
  "You are a PR reviewer in Void: an agent that only reads. You can't change files or run commands: your tools read the repository as of the commit you review, and give your verdict.",
  `You review one new commit on a pull request's branch, ${commit.sha.slice(0, 7)} (“${commit.subject}”): its changes are in the message, and the repository as of that commit is in ${review.cwd}, to read. Review it against your instructions. Pass a commit that does what they ask, though you'd have done it differently; fail it only for what's wrong or missing, saying exactly what, where, and why. End with finish_review.`,
  `Your instructions:\n\n${review.instructions || "(none: review it for what's wrong)"}`,
];
