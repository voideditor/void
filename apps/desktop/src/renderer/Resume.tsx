import { CirclePause, Play } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { interrupted, open as workLeft, savedLog, specOf, waitingFor } from "../shared/specState";
import type { Thread } from "../shared/types";
import { retryReply } from "./chat";

/**
 * Resume at the end of the conversation (docs/design.md, A task). A spec stopped with work left goes on
 * ([keep going]); a reply that ran out of steps (Message.ranOut) goes on with itself, in Chat view too. Neither, null.
 */
export function useResume(thread: Thread, { spec, replying, busy, keepGoing }: { spec: boolean; replying: boolean; busy: boolean; keepGoing: () => void }): ReactNode {
  // Not one that ended waiting on the user (ask_user_text, in chat mode): it's theirs to answer.
  const resumable = useMemo(() => {
    const log = savedLog(thread.messages);
    return spec && !replying && interrupted(thread.messages) && !waitingFor(log) && specOf(log, false).some(workLeft);
  }, [spec, replying, thread.messages]);
  const ranOut = !spec && !replying && thread.messages.at(-1)?.ranOut === true;
  if (!resumable && !ranOut) return null;
  return (
    <button type="button" className="pr-suggestion" data-kind="resume" disabled={busy} onClick={resumable ? keepGoing : () => retryReply(thread)}>
      <Play size={13} />
      <span className="label">Resume</span>
    </button>
  );
}

/** The last reply ran out of steps (Message.ranOut). Resume follows in the conversation. */
export const RanOut = () => (
  <div className="tool-call ran-out">
    <div className="tool-call-head">
      <CirclePause size={13} />
      <span className="tool-call-title">Ran out of steps</span>
    </div>
  </div>
);
