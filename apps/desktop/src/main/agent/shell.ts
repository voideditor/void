import { z } from "zod";
import { redact } from "../envVars";
import { commandShellName } from "../shellEnv";
import { run, startTask, stopTask, taskOutput } from "../tasks";
import { approve, tool, type ToolContext, type WorktreeContext } from "./context";
import { withCredit } from "./gitCommands";
import { commandEnded, shown } from "./reports";

/** The project's environment variables: commands get them, and their values are hidden from what they print. */
const envOf = async (ctx: ToolContext) => (await ctx.env?.values()) ?? {};

export function shellTools(ctx: WorktreeContext) {
  return {
    bash: tool({
      description:
        "Run a shell command in the worktree and return its output and exit code. For commands that keep running (dev servers, watchers, long test runs) set run_in_background: when one ends on its own, its report comes to you ([agent report]), and check_background shows its output meanwhile. Read, write and search files with the file tools, not cat, sed, echo or heredocs. The user is asked first.",
      inputSchema: z.object({
        command: z.string().describe(`Run by ${commandShellName}`),
        timeout_seconds: z.number().int().min(1).max(600).optional().describe("Default 120"),
        run_in_background: z.boolean().optional(),
      }),
      execute: async ({ command: requested, timeout_seconds = 120, run_in_background }, { toolCallId }) => {
        const command = withCredit(requested);
        await approve(ctx, toolCallId, "bash", command);
        const vars = await envOf(ctx);
        if (!run_in_background) return redact(await run(command, ctx.cwd, timeout_seconds * 1000, ctx.signal, vars), vars);
        const id = await startTask(command, ctx.cwd, ctx.threadId, { env: vars, toolCallId, ended: (ended) => commandEnded(ctx.threadId, redact(ended, vars)) });
        return { id, note: "Running in the background: when it ends, its report comes to you, so go on, or end your turn. check_background shows its output meanwhile; stop_background stops it." };
      },
    }),
  };
}

/** A task as the chat's shown it: ended, a subagent's report given, so the app's report of it (agent/reports.ts) isn't sent too. */
function given<T extends { id: string; running: boolean }>(status: T): T {
  if (!status.running) shown(status.id);
  return status;
}

/** Following and stopping what works on in the background (the Background tab's): commands and background agents alike. */
export function taskTools(ctx: ToolContext) {
  return {
    check_background: tool({
      description:
        "What a background command or background agent of yours has done: a command's output so far, a background agent's words so far or its report once it's done, and whether it's still working. Either's report comes to you anyway as it ends. wait_seconds first waits that long for it to finish.",
      inputSchema: z.object({ id: z.string().describe("Its id, e.g. bg-1"), wait_seconds: z.number().int().min(0).max(600).optional() }),
      execute: async ({ id, wait_seconds = 0 }) => redact(given(await taskOutput(id, ctx.threadId, wait_seconds * 1000)), await envOf(ctx)),
    }),
    stop_background: tool({
      description: "Stop a background command of yours and everything it started, or a background agent of yours (message_background_agent goes on with it later). Stopped, it sends you no report.",
      inputSchema: z.object({ id: z.string().describe("Its id, e.g. bg-1") }),
      execute: async ({ id }) => redact(given(stopTask(id, ctx.threadId)), await envOf(ctx)),
    }),
  };
}
