import type { ReactNode } from "react";
import type { useChatScroll } from "./chatScroll";
import { FileLinks } from "./fileLinks";
import { ChatOf } from "./Markdown";
import { RightClickMenus } from "./RightClickMenu";
import { ScrollDownIcon } from "./ui/ComposerIcons";

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * A chat's messages (`children`), scrolled by `scroll`; the files they mention, in `worktree`, linked to open; the chat (`chat`)
 * they're in. Under them, its way back down (ScrollDown).
 */
export function ChatPane({ scroll, chat = null, worktree, onOpenFile, children }: { scroll: ReturnType<typeof useChatScroll>; chat?: string | null; worktree: string | null; onOpenFile: (file: string, line: number | null) => void; children: ReactNode }) {
  return (
    <>
      <div className="messages" ref={scroll.scrollRef}>
        <RightClickMenus>
          <div className="messages-inner" ref={scroll.contentRef}>
            <ChatOf.Provider value={chat}>
              <FileLinks worktree={worktree} onOpen={onOpenFile}>{children}</FileLinks>
            </ChatOf.Provider>
          </div>
        </RightClickMenus>
      </div>
      <ScrollDown atBottom={scroll.atBottom} onDown={(animation) => void scroll.scrollToBottom(animation)} />
    </>
  );
}

/**
 * A chat scrolled up from its end (docs/design.md, Scrolled up): a round button just over the end of its messages (over its input
 * box, in a chat; a side chat's too), in the middle, that goes back down to its latest message, smoothly (at once, for reduced
 * motion; the user's call, Dec 31: "make it so the standard down arrow appears if you're scrolled up"). None at its end, or near it
 * (chatScroll.ts atBottom), and nothing of it at all: no place of its own, nothing between the messages and the box. Over the
 * messages, never the box, from a place with no height of its own while it shows, so nothing moves as it comes and goes.
 */
function ScrollDown({ atBottom, onDown }: { atBottom: boolean; onDown: (animation: "smooth" | "instant") => void }) {
  if (atBottom) return null;
  return (
    <div className="scroll-down-place">
      <button type="button" className="scroll-down" aria-label="Scroll to bottom" onClick={() => onDown(reducedMotion.matches ? "instant" : "smooth")}>
        <ScrollDownIcon size={20} />
      </button>
    </div>
  );
}
