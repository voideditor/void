import clsx from "clsx";
import type { ReactNode } from "react";
import type { useChatScroll } from "./chatScroll";
import { FileLinks } from "./fileLinks";
import { ChatOf } from "./Markdown";
import { RightClickMenus } from "./RightClickMenu";
import { ScrollDownIcon } from "./ui/ComposerIcons";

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
      <ScrollDown atBottom={scroll.atBottom} onDown={scroll.toEnd} />
    </>
  );
}

/**
 * A chat scrolled up from its end (docs/design.md, Scrolled up): a round button just over the end of its messages (over its input
 * box, in a chat; a side chat's and a teammate's too: RemoteTask.tsx), in the middle (the user's call, Dec 31: "make it so the
 * standard down arrow appears if you're scrolled up"), that takes it to its latest message at once, in the frame it's clicked,
 * never a slow scroll (Jan 1: "when click on downarrow make it happen instantly not slow scroll"). None at its end, or near it
 * (chatScroll.ts atBottom). It fades in and out where it is (Andrew's call, Jan 1: "smoothly fades in/out instead of abruptly
 * appearing/disappearing"), so it's always here, hidden at the chat's end; but a chat opened or come back to scrolled up has it at
 * once, no fade (chatScroll.ts useDrawn). Over the messages, never the box, from a place with no height of its own, so nothing
 * moves as it comes and goes.
 */
export function ScrollDown({ atBottom, onDown }: { atBottom: boolean; onDown: () => void }) {
  return (
    <div className="scroll-down-place">
      <button type="button" className={clsx("scroll-down", !atBottom && "shown")} aria-label="Scroll to bottom" onClick={onDown}>
        <ScrollDownIcon />
      </button>
    </div>
  );
}
