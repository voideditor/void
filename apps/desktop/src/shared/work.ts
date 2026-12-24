import type { UIMessage } from "ai";

/**
 * What a chat's agent set working beside its replies (main/tasks.ts): a background agent (start_background_agent's, or a
 * follow-up's, message_background_agent's: in the background or waited for) or a command run in the background, from when it
 * started to when it ended. The conversation shows a count of what's still going (docs/design.md, Running).
 * Each opens in the side column (A run).
 */
export interface WorkItem {
  /** check_background's and stop_background's, e.g. "bg-3". */
  id: string;
  kind: "agent" | "command";
  /** A background agent's description; a command as it was run. */
  title: string;
  /** The tool call that started it: its line in the chat. */
  toolCallId: string;
  /** False for a background agent the reply waits on. Its call already appears in the reply. */
  background: boolean;
  startedAt: number;
  /** Null while it works. */
  endedAt: number | null;
  /** A command's exit code; a background agent's 0, or 1 if it failed or was stopped. */
  exitCode: number | null;
  /** Stopped (stop_background, interrupt_agent, or the user's Stop), not ended by itself. */
  stopped: boolean;
  /** Void closed during the agent's turn, or the connection was lost and it goes on once that's back. */
  interrupted?: boolean;
}

/** What a run's tab shows of a background agent or command (Api.taskLog): its steps and words so far, or its output. */
export interface WorkLog {
  item: WorkItem;
  /** A command's output, its last 200,000 characters. */
  output: string;
  /** A background agent's reply so far, as a chat's: its words and tool calls. */
  log: UIMessage | null;
  /** A background agent's chat (docs/design.md, Agents): what it was asked, then its turns, the one going as it's written. */
  chat?: UIMessage[];
}
