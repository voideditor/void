import { useState } from "react";

/** Says something to the agent. */
export type Reply = (text: string) => Promise<void>;

/** A line to reply to the agent on, as tall as what's typed: Enter sends it, cleared as it goes, back if it fails. */
export function ReplyField({ onSend }: { onSend: Reply }) {
  const [text, setText] = useState("");
  return (
    <textarea
      className="reply-field"
      aria-label="Reply"
      placeholder="Reply"
      rows={1}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        const typed = text.trim();
        if (!typed) return;
        setText("");
        void onSend(typed).catch(() => setText(typed));
      }}
    />
  );
}
