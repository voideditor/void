import path from "node:path";
import { z } from "zod";
import { withCommitCredit } from "../commitCredit";
import { emit } from "../ipc";
import { userShell } from "../shellEnv";
import { readTerminal, runInTerminal } from "../terminal";
import { approve, tool, type WorktreeContext } from "./context";

/** The terminal panel the user sees, one shell per worktree. */
export function terminalTools(ctx: WorktreeContext) {
  return {
    run_in_terminal: tool({
      description:
        "Type a command into the user's terminal panel for this worktree and press Return, so they watch it run (and can interact with it). Returns what the terminal shows once output settles, at most 5 s later. Prefer bash when you need the full output. Void asks for permission when required.",
      inputSchema: z.object({ command: z.string() }),
      execute: async ({ command: requested }, { toolCallId }) => {
        const command = await withCommitCredit(requested, path.basename(userShell));
        await approve(ctx, toolCallId, "run_in_terminal", command);
        emit("panel:show", "terminal", ctx.threadId);
        return { screen: await runInTerminal(ctx.cwd, command) };
      },
    }),
    read_terminal: tool({
      description: "The last lines of the user's terminal panel for this worktree.",
      inputSchema: z.object({ lines: z.number().int().min(1).max(500).optional().describe("Default 60") }),
      execute: async ({ lines = 60 }) => ({ screen: await readTerminal(ctx.cwd, lines) }),
    }),
  };
}
