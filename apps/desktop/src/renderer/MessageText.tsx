import type { FileUIPart } from "ai";
import clsx from "clsx";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FileCards } from "./FileCards";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";
import { holdHover } from "./ui/holdHover";

export function MessageSender({ name }: { name: string }) {
  return (
    <Tip label={<bdi>{name}</bdi>}>
      <span className="message-sender" role="img" aria-label={name}>
        <Avatar name={name} />
      </span>
    </Tip>
  );
}

/** Human bubbles and messages between chats fold past ten lines. Measure before the first frame, so they never flash open. */
export function useMessageFold(text: string, title?: string | null) {
  const words = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  // Other words in its place (a message edited), not more of the same (one still being written), fold again as any do at first.
  const [read, setRead] = useState(text);
  if (read !== text) {
    setRead(text);
    if (!text.startsWith(read)) setOpen(false);
  }
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || open) return;
    const long = () => el.scrollHeight > el.clientHeight + 1;
    // As it's put in the page; but not one a long chat lays out only once it's scrolled near (styles.css, .messages-inner's
    // content-visibility): measuring each of hundreds of those would lay each out on its own. Those as they're laid out.
    if (getComputedStyle(el.closest(".messages-inner > *") ?? el).contentVisibility === "visible") setLong(long());
    // Laid out (shown later, a kept chat shown again, or resized): measured again before that frame's drawn, never a frame after.
    const observer = new ResizeObserver(() => flushSync(() => setLong(long())));
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, title, open]);
  const more = long && (
    <button type="button" className="button ghost small message-more" aria-expanded={open} onClick={(e) => { holdHover(e); setOpen(!open); }}>
      {open ? "See less" : "See more"}
    </button>
  );
  return { words, more, fold: clsx(long && "long", open && "open") };
}

/** Its words in their bubble, the files sent with them atop it, inside it (FileCards). */
export function MessageText({ title, text, files = [], sender }: { title: string | null; text: string; files?: FileUIPart[] | undefined; sender?: string | undefined }) {
  const { words, more, fold } = useMessageFold(text, title);
  return (
    <div className={clsx("message", sender && "with-sender", fold)}>
      {sender && <MessageSender name={sender} />}
      <FileCards className="message-attachments" files={files} />
      <div ref={words} className="message-text">
        {title && <span className="message-title">{title}</span>}
        {text}
      </div>
      {more}
    </div>
  );
}
