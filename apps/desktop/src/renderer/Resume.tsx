import { CirclePause, Play } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { interrupted, open as workLeft, savedLog, specOf, waitingFor } from "../shared/specState";
import type { Thread } from "../shared/types";
import { retryReply } from "./chat";

/**
 * An interrupted chat continues with its saved partial reply in context. Before the first output,
 * ask for the outstanding reply directly so we don't send the user's prompt twice.
 */
export function useResume(thread: Thread, { spec, replying, busy, keepGoing }: { spec: boolean; replying: boolean; busy: boolean; keepGoing: () => void }): ReactNode {
  // Not one that ended waiting on the user (ask_user_text, in chat mode): it's theirs to answer.
  const last = thread.messages.at(-1);
  const recovered = thread.stopped?.by === "quit";
  const resumable = useMemo(() => {
    if (replying || !thread.messages.length) return false;
    if (!spec && !recovered) return last?.ranOut === true;
    const log = savedLog(thread.messages);
    if (waitingFor(log)) return false;
    return !spec || (interrupted(thread.messages) && specOf(log, false).some(workLeft));
  }, [spec, replying, recovered, last, thread.messages]);
  if (!resumable) return null;
  const resume = spec || (recovered && last?.role === "assistant") ? keepGoing : () => retryReply(thread);
  return (
    <>
      {recovered && <Paused label="Interrupted" />}
      <button type="button" className="pr-suggestion" data-kind="resume" disabled={busy} onClick={resume}>
        <Play size={13} />
        <span className="label">Resume</span>
      </button>
    </>
  );
}

export const Paused = ({ label }: { label: string }) => (
  <div className="tool-call ran-out">
    <div className="tool-call-head">
      <CirclePause size={13} />
      <span className="tool-call-title">{label}</span>
    </div>
  </div>
);
