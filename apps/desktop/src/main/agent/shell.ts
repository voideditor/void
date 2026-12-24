import { z } from "zod";
import { withCommitCredit } from "../commitCredit";
import { changesPullRequests, forgetPullRequests } from "../github";
import { commandShellName } from "../shellEnv";
import { run, startTask, stopTask, taskOutput } from "../tasks";
import { approve, tool, type ToolContext, type WorktreeContext } from "./context";
import { commandEnded, shown } from "./reports";

/** The project's environment variables: commands get them, and their values are hidden from what they print. */
const envOf = async (ctx: ToolContext) => (await ctx.env?.values()) ?? {};

export function shellTools(ctx: WorktreeContext) {
  return {
    bash: tool({
      description:
        "Run a shell command in your worktree and get back its output and exit code. If the command keeps running, like a dev server, a watcher or a long test run, set run_in_background. You can then carry on, look at its output with check_background, and get a message that starts with [agent report] when it ends by itself. To read, write or search files, use the file tools instead of cat, sed, echo or heredocs. Void asks the user for permission when it needs to.",
      inputSchema: z.object({
        command: z.string().describe(`The command to run, in ${commandShellName}.`),
        timeout_seconds: z.number().int().min(1).max(600).optional().describe("How long it can take before it's stopped, in seconds (120 by default)."),
        run_in_background: z.boolean().optional().describe("Set this to let it run while you carry on."),
      }),
      execute: async ({ command: requested, timeout_seconds = 120, run_in_background }, { toolCallId }) => {
        const command = await withCommitCredit(requested, commandShellName);
        await approve(ctx, toolCallId, "bash", command);
        const vars = await envOf(ctx);
        ctx.signal.throwIfAborted();
        // The page reads the worktree's project again as the call ends (worktreeChanged): with the pull requests as they are now.
        if (!run_in_background) return run(command, ctx.cwd, timeout_seconds * 1000, ctx.signal, vars).finally(() => changesPullRequests(command) && forgetPullRequests());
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
        "See what one of your background commands has printed so far, and whether it's still running. This is only for commands. You don't need to check on background agents, because their answers come to you by themselves.",
      inputSchema: z.object({ id: z.string().describe("The command's id, like bg-1."), wait_seconds: z.number().int().min(0).max(600).optional().describe("Give it up to this many seconds to finish first.") }),
      execute: async ({ id, wait_seconds = 0 }) => given(await taskOutput(id, ctx.threadId, wait_seconds * 1000, ctx.signal)),
    }),
    stop_background: tool({
      description: "Stop one of your background commands, along with anything it started. You won't get a message about it ending, since you stopped it yourself. To stop a background agent, use interrupt_agent.",
      inputSchema: z.object({ id: z.string().describe("The command's id, like bg-1.") }),
      execute: async ({ id }) => given(stopTask(id, ctx.threadId)),
    }),
  };
}
