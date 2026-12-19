import { isToolUIPart } from "ai";
import { toldText } from "../shared/specState";
import type { AgentKind, AgentThread, Attachment, Message } from "../shared/types";
import { textDataUrl } from "./attachments";
import { describeCall, failedCall, showsToolCall } from "./ToolCall";

const AGENTS: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", opencode: "OpenCode", cursor: "Cursor", copilot: "Copilot" };

/** After a call's line, how it ended where it didn't go through: failed, or what the user's no told the agent. */
function ending(part: Parameters<typeof failedCall>[0]): string {
  if (failedCall(part)) return " (failed)";
  return part.state === "output-error" ? ` (${part.errorText})` : "";
}

/**
 * Another agent's chat as a Markdown file, to go on with in a chat here: its messages under who sent them, with a line for each
 * tool call (not their results); paths in the worktree, relative to it. It came from that agent's chat ("Claude Code chat").
 */
export function chatFile(thread: AgentThread, messages: Message[]): Attachment {
  const agent = AGENTS[thread.agent];
  const blocks = [`# ${thread.title}`, `A chat with ${agent} in \`${thread.worktreePath}\`.`];
  for (const m of messages) {
    if (m.summary || m.role === "user") {
      blocks.push(m.summary ? "## Summary of the chat before this" : "## User", m.text.trim());
      continue;
    }
    const reply: string[] = [];
    let calls: string[] = [];
    const end = () => {
      if (calls.length > 0) reply.push(calls.join("\n"));
      calls = [];
    };
    const say = (text: string | null) => {
      if (!text?.trim()) return;
      end();
      reply.push(text.trim());
    };
    for (const part of m.parts ?? [{ type: "text", text: m.text }]) {
      if (isToolUIPart(part) && showsToolCall(part)) {
        const line = describeCall(part, "whole")[1].replaceAll(`${thread.worktreePath}/`, "").replace(/\s+/g, " ").trim();
        calls.push(`- ${line.length > 300 ? `${line.slice(0, 300)}…` : line}${ending(part)}`);
      } else if (part.type === "text") say(part.text);
      else if (isToolUIPart(part)) say(toldText(part));
    }
    end();
    if (reply.length > 0) blocks.push(`## ${agent}`, ...reply);
  }
  const filename = `${thread.title.replace(/[\\/:*?"<>|]+/g, "-").trim().slice(0, 80) || "Chat"}.md`;
  return { type: "file", mediaType: "text/markdown", filename, url: textDataUrl(`${blocks.join("\n\n")}\n`, "text/markdown"), from: `${agent} chat` };
}
