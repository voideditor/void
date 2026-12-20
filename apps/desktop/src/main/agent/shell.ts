import { z } from "zod";
import { commandShellName } from "../shellEnv";
import type { Store } from "../store";
import { run, startTask, stopTask, taskOutput } from "../tasks";
import { approve, tool, type ToolContext, type WorktreeContext } from "./context";
import { withCredit } from "./gitCommands";
import { commandEnded, shown } from "./reports";
import { checkedGitCommand } from "./shipping";

/** The project's environment variables: commands get them, and their values are hidden from what they print. */
const envOf = async (ctx: ToolContext) => (await ctx.env?.values()) ?? {};

/** Only the task's own shell can ship. checkedGitCommand enforces the project's permissions. */
const SHIPPING = [
  "Respect explicit user and project restrictions. After integrating and checking a change, proceed through commit, push, review, PR creation and merge without waiting for another request. Skip read-only tasks, unrelated work and completed steps.",
  "Use bash separately for each step. Void asks for permission when required; don't ask twice. Stop on a disabled step, failure, skip or decline. Address feedback before continuing. If the user chooses Not now, wait for their request or a change in the work.",
  "Commit only relevant files with `git commit -m 'message' -- file1 file2`, without staging. Push with `git push -u origin HEAD`. For a different requested branch use `git push origin HEAD:refs/heads/<destination>` and stop unless asked for more.",
  "Before opening or merging a PR use list_reviewers and run_reviewers. Fix failures and rerun those bots. Tell the user what you can't fix.",
  "If no PR exists use `gh pr create --base <default> --head <branch> --title '...' --body '...'`. Immediately use `gh pr merge <number> --squash --match-head-commit <full sha>` on a new or updated PR. If Void is watching checks, report status without polling. Retry that exact commit when checks pass.",
].join("\n");

export function shellTools(ctx: WorktreeContext, store: Store) {
  return {
    bash: tool({
      description:
        "Run a shell command in the worktree and return its output and exit code. For commands that keep running (dev servers, watchers, long test runs) set run_in_background: when one ends on its own, its report comes to you ([agent report]), and check_background shows its output meanwhile. Read, write and search files with the file tools, not cat, sed, echo or heredocs. Void asks for permission when required." + (ctx.lead ? `\n${SHIPPING}\n${ctx.gitSettings ?? ""}` : ""),
      inputSchema: z.object({
        command: z.string().describe(`Run by ${commandShellName}`),
        timeout_seconds: z.number().int().min(1).max(600).optional().describe("Default 120"),
        run_in_background: z.boolean().optional(),
      }),
      execute: async ({ command: requested, timeout_seconds = 120, run_in_background }, { toolCallId }) => {
        const checked = await checkedGitCommand(ctx, store, toolCallId, requested);
        if (checked && typeof checked !== "string") return checked;
        const command = checked ?? withCredit(requested);
        if (checked === null) await approve(ctx, toolCallId, "bash", command);
        const vars = await envOf(ctx);
        ctx.signal.throwIfAborted();
        // A later Git step needs the result of this one, not a background task id.
        if (checked !== null || !run_in_background) return run(command, ctx.cwd, timeout_seconds * 1000, ctx.signal, vars);
        const id = await startTask(command, ctx.cwd, ctx.threadId, { env: vars, toolCallId, ended: (ended) => commandEnded(ctx.threadId, ended) });
        return { id, note: "Running in the background: when it ends, its report comes to you, so go on, or end your turn. check_background shows its output meanwhile; stop_background stops it." };
      },
    }),
  };
}

/** A command whose result the chat has already seen needs no automatic report. */
function given<T extends { id: string; running: boolean }>(status: T): T {
  if (!status.running) shown(status.id);
  return status;
}

/** Following and stopping background commands. Agents have their own tools. */
export function taskTools(ctx: ToolContext) {
  return {
    check_background: tool({
      description:
        "Check a background command's output and whether it's still running. wait_seconds waits up to that long for it to finish. Background agents report automatically.",
      inputSchema: z.object({ id: z.string().describe("Its id, e.g. bg-1"), wait_seconds: z.number().int().min(0).max(600).optional() }),
      execute: async ({ id, wait_seconds = 0 }) => given(await taskOutput(id, ctx.threadId, wait_seconds * 1000)),
    }),
    stop_background: tool({
      description: "Stop a background command of yours and everything it started. A stopped command sends no report. For a background agent use interrupt_agent.",
      inputSchema: z.object({ id: z.string().describe("Its id, e.g. bg-1") }),
      execute: async ({ id }) => given(stopTask(id, ctx.threadId)),
    }),
  };
}
