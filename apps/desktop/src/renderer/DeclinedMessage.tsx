import { CopyButton } from "./Markdown";
import { MessageText } from "./MessageText";

/** The same decision on the host and every viewer, outside the agent's transcript. */
export function DeclinedMessage({ text, senderName }: { text: string; senderName?: string | undefined }) {
  return (
    <div className="message-row declined-request">
      <MessageText title={null} text={text} sender={senderName} />
      <span className="message-edit-buttons field-about" role="status">Declined</span>
      <CopyButton className="message-copy" text={text} what="the message" tip={false} />
    </div>
  );
}
