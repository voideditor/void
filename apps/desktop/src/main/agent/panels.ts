import path from "node:path";
import { z } from "zod";
import { withCommitCredit } from "../commitCredit";
import { emit } from "../ipc";
import { userShell } from "../shellEnv";
import { readTerminal, runInTerminal } from "../terminal";
import { approve, ASKS, tool, type WorktreeContext } from "./context";

/** The terminal panel the user sees, one shell per worktree. */
export function terminalTools(ctx: WorktreeContext) {
  return {
    run_in_terminal: tool({
      description:
        `Run a command in the user's own terminal for this worktree, where they can watch it and type into it. Use it when a command needs them, like one that asks for a password. You get back what the terminal shows once its output pauses, or after 10 seconds. To run something yourself and see all of its output, use bash. ${ASKS}`,
      inputSchema: z.object({ command: z.string().describe("The command to run.") }),
      execute: async ({ command: requested }, { toolCallId }) => {
        const command = await withCommitCredit(requested, path.basename(userShell));
        await approve(ctx, toolCallId, "run_in_terminal", command);
        emit("panel:show", "terminal", ctx.threadId);
        return { screen: await runInTerminal(ctx.cwd, command) };
      },
    }),
    read_terminal: tool({
      description: "See the last lines of the user's own terminal for this worktree. Use it when they mention something they ran or saw there.",
      inputSchema: z.object({ lines: z.number().int().min(1).max(500).optional().describe("How many lines to read (60 by default).") }),
      execute: async ({ lines = 60 }) => ({ screen: await readTerminal(ctx.cwd, lines) }),
    }),
  };
}
