import { useQuery } from "@tanstack/react-query";
import type { FileUIPart, UIMessage } from "ai";
import { useEffect, useMemo, type ReactNode } from "react";
import type { AgentThread, Message } from "../shared/types";
import { useErrorPopup } from "./ui/ErrorPopups";
import { chatFile } from "./chatFile";
import { useChatScroll } from "./chatScroll";
import { agentThreadQuery } from "./queries";
import { ChatPane, MessageList, PinnedPlan, pinnedTodo } from "./ThreadView";

// Messages a read didn't change stay the same objects (TanStack Query keeps equal data), and so do their UI messages: only
// new ones are drawn.
const uiMessages = new WeakMap<Message, UIMessage>();
function toUIMessage(m: Message): UIMessage {
  let ui = uiMessages.get(m);
  if (!ui) uiMessages.set(m, (ui = { id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
  return ui;
}

interface AgentThreadViewProps {
  thread: AgentThread;
  onRun: (command: string) => void;
  onOpenFile: (file: string, line: number | null) => void;
  /** Goes on with a Claude Code chat in a new chat here, with the chat attached as Markdown. */
  onContinue: (file: FileUIPart) => void;
  /** Floats over the bottom of the chat: the task's next step. */
  suggestion?: ReactNode;
}

/** Another coding agent's chat as its files have it, read again when they change; only read. */
export function AgentThreadView({ thread, onRun, onOpenFile, onContinue, suggestion }: AgentThreadViewProps) {
  const { data, error, refetch } = useQuery(agentThreadQuery(thread));
  useErrorPopup(error, "Couldn’t read this chat");
  // The sidebar looks for changes every few seconds; read again when it finds one.
  useEffect(() => {
    if (data && thread.updatedAt >= data.readAt) void refetch();
  }, [data, thread.updatedAt, refetch]);
  // Not the agent's summaries of earlier records: they're for going on with the chat.
  const messages = useMemo(() => (data?.messages ?? []).filter((m) => !m.summary).map(toUIMessage), [data]);
  const scroll = useChatScroll(data !== undefined);
  const pinned = useMemo(() => pinnedTodo(messages), [messages]);
  const continues = thread.agent === "claude";
  return (
    <div className="thread" data-title={thread.title}>
      <ChatPane scroll={scroll} worktree={thread.worktreePath} onOpenFile={onOpenFile}>
        <MessageList messages={messages} onRun={onRun} pinned={pinned?.toolCallId ?? null} />
      </ChatPane>
      <PinnedPlan part={pinned} />
      {(continues || suggestion) && (
        <div className="thread-composer agent-continue">
          <div className="agent-continue-box">
            {suggestion && <div className="composer-suggestion">{suggestion}</div>}
            {continues && <button type="button" className="button large" disabled={!data} onClick={() => data && onContinue(chatFile(thread, data.messages))}>Continue in Void</button>}
          </div>
        </div>
      )}
    </div>
  );
}
