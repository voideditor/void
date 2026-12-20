import type { TeammateSource } from "../shared/teams";
import { IncomingMessage } from "./ChatMessage";
import { CopyButton } from "./Markdown";
import { MessageText } from "./MessageText";

/** The same decision on the host and every viewer, outside the agent's transcript. */
export function DeclinedMessage({ text, senderName, viaChat }: { text: string; senderName?: string | undefined; viaChat?: TeammateSource | undefined }) {
  return (
    <div className="message-row declined-request">
      {viaChat ? <IncomingMessage viaChat={viaChat} text={text} sender={senderName} /> : <MessageText title={null} text={text} sender={senderName} />}
      <span className="message-edit-buttons field-about" role="status">Declined</span>
      {!viaChat && <CopyButton className="message-copy" text={text} what="the message" tip={false} />}
    </div>
  );
}
