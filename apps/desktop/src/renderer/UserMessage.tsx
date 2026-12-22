import type { UIMessage } from "ai";
import { useContext } from "react";
import { userCall, waitingFor } from "../shared/messages";
import { agentMessage, TerminalRan } from "./AppLines";
import { IncomingMessage, messageAuthor } from "./ChatMessage";
import { FileCards } from "./FileCards";
import { isRecord } from "./ToolCall";
import { UserBubble } from "./UserBubble";
import { Remote } from "./Widget";

/**
 * A task's title on its first message, or what the agent was waiting for above the user's reply. A steer was sent while the
 * reply went, before it ended waiting on them: it answers nothing the reply asked, however close behind it it went in.
 */
function messageTitle(message: UIMessage, previous?: UIMessage): string | null {
  if (isRecord(message.metadata)) {
    if (typeof message.metadata.title === "string") return message.metadata.title;
    if (message.metadata.inboxId || message.metadata.steered) return null;
  }
  return previous ? waitingFor([previous])?.what ?? null : null;
}

/** A user's message in a chat (MessageList's): as typed; files alone, with no words, have no bubble. */
export function UserMessage({ message: m, previous }: { message: UIMessage; previous?: UIMessage | undefined }) {
  const { sender, viaChat } = messageAuthor(m, useContext(Remote));
  const text = m.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
  const agent = agentMessage(m.metadata, text);
  if (agent) return agent;
  if (viaChat) return <IncomingMessage viaChat={viaChat} sender={sender} text={text} />;
  const files = m.parts.filter((part) => part.type === "file");
  const call = isRecord(m.metadata) && (m.metadata.inboxId || m.metadata.sender) ? null : userCall(text);
  if (call?.name === "terminal") return <TerminalRan text={call.text} />;
  const title = messageTitle(m, previous);
  return (
    <>
      {title || text || sender ? <UserBubble id={m.id} sender={sender} title={title} text={text} files={files} /> : <FileCards className="message-files" files={files} />}
    </>
  );
}
