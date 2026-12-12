import { z } from "zod";
import { createTools, systemPrompt, type ToolContext } from "../agent";
import { tool } from "../agent/context";
import { worktreeChanged } from "../status";
import type { Store } from "../store";
import { startSubagentTask } from "../tasks";
import { agentReply } from "./reply";
import type { Agent, AgentTurn, Found } from "./types";

export interface ChatAgent extends Pick<AgentTurn, "model" | "effort" | "fast" | "learned" | "env"> {
  agent: Agent;
  found: Found;
}

/**
 * The `agent` tool of a chat whose replies come from a coding agent: a subagent is another turn of the same agent and
 * model, in a conversation of its own that isn't kept, with the app's tools (but starting subagents and asking the user).
 * Its report is all the chat's agent gets.
 */
export function agentSubagentTool(ctx: ToolContext, store: Store, chat: ChatAgent) {
  const subagent = async (prompt: string, signal: AbortSignal, said?: (text: string) => void): Promise<string> => {
    const own: ToolContext = { ...ctx, signal };
    let text = "";
    await agentReply({
      ...chat,
      session: null,
      prompt,
      system: systemPrompt(own, true),
      cwd: ctx.cwd ?? store.dir,
      tools: createTools(own, store, { subagent: true }),
      ephemeral: true,
      signal,
      approve: ({ id, tool: name, summary }) => ctx.approve(id ?? `subagent-${Date.now()}`, name, summary),
      write: (chunk) => {
        if (chunk.type === "text-delta") said?.((text += chunk.delta));
        if (chunk.type === "tool-output-available" && ctx.cwd) worktreeChanged(ctx.cwd);
      },
    });
    return text.trim() || "The subagent finished without a report.";
  };
  return tool({
    description:
      "Start a subagent for a self-contained piece of work: research across many files, a separate change, a review. It has your tools (but can't start subagents), works where you do, and returns only its final report. It can't see this chat, so give it a complete prompt. With run_in_background, it works on while you go on: task_output gives its report once it's done, and task_stop stops it.",
    inputSchema: z.object({
      description: z.string().describe("A few words, shown to the user"),
      prompt: z.string().describe("Everything the subagent needs to know"),
      run_in_background: z.boolean().optional(),
    }),
    execute: async ({ description, prompt, run_in_background }, { abortSignal }) => {
      if (run_in_background) {
        const task = startSubagentTask(description, ctx.threadId, (signal, said) => subagent(prompt, signal, said));
        return { task, note: "Working in the background. task_output gives its report once it's done; task_stop stops it." };
      }
      return { report: await subagent(prompt, abortSignal ?? ctx.signal) };
    },
  });
}
