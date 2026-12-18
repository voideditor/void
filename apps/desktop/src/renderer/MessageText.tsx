import type { FileUIPart } from "ai";
import clsx from "clsx";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { FileCards } from "./FileCards";
import { Tip } from "./Tip";
import { Avatar } from "./ui/Avatar";

export function MessageSender({ name }: { name: string }) {
  return (
    <Tip label={<bdi>{name}</bdi>}>
      <span className="message-sender" role="img" aria-label={name}>
        <Avatar name={name} />
      </span>
    </Tip>
  );
}

/**
 * Its words in their bubble, the files sent with them atop it, inside it (FileCards); past ten lines, folded there as Claude's
 * are, fading out into the bubble, See more under them opening it all, See less folding it again. Measured before it's drawn,
 * so it never shows unfolded first.
 */
export function MessageText({ title, text, files = [], sender }: { title: string | null; text: string; files?: FileUIPart[] | undefined; sender?: string | undefined }) {
  const words = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || open) return;
    const long = () => el.scrollHeight > el.clientHeight + 1;
    // As it's put in the page; but not one a long chat lays out only once it's scrolled near (styles.css, .messages-inner's
    // content-visibility): measuring each of hundreds of those would lay each out on its own. Those as they're laid out.
    if (getComputedStyle(el.closest(".messages-inner > *, .spec-view > *") ?? el).contentVisibility === "visible") setLong(long());
    // Laid out (shown later, a kept chat shown again, or resized): measured again before that frame's drawn, never a frame after.
    const observer = new ResizeObserver(() => flushSync(() => setLong(long())));
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, title, open]);
  return (
    <div className={clsx("message", sender && "with-sender", long && "long", open && "open")}>
      {sender && <MessageSender name={sender} />}
      <FileCards className="message-attachments" files={files} />
      <div ref={words} className="message-text">
        {title && <strong className="message-title">{title}</strong>}
        {text}
      </div>
      {long && (
        <button type="button" className="button ghost small message-more" onClick={() => setOpen(!open)}>
          {open ? "See less" : "See more"}
        </button>
      )}
    </div>
  );
}
