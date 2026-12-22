import { CirclePause, TriangleAlert } from "lucide-react";
import { useMemo } from "react";
import { savedLog, waitingFor } from "../shared/messages";
import type { Thread } from "../shared/types";
import { retryReply } from "./chat";
import type { useDraft } from "./chatDraft";

interface ResumeOptions {
  replying: boolean;
  draft: Pick<ReturnType<typeof useDraft>, "busy" | "sending">;
  reply: (said: string) => Promise<void>;
  scroll: () => void;
}

/**
 * An interrupted chat continues with its saved partial reply in context. Before the first output,
 * ask for the outstanding reply directly so we don't send the user's prompt twice.
 */
export function useResume(thread: Thread, { replying, draft, reply, scroll }: ResumeOptions) {
  const last = thread.messages.at(-1);
  const busy = replying || draft.busy;
  const stopped = thread.stopped?.by === "quit" || thread.stopped?.by === "you";
  const resumable = useMemo(() => {
    if (busy || !last || (!stopped && !last.ranOut)) return false;
    return !waitingFor(savedLog(thread.messages));
  }, [busy, stopped, last, thread.messages]);
  if (!resumable) return;
  return () => {
    scroll();
    if (!stopped || last?.role !== "assistant") return retryReply(thread);
    void draft.sending(() => reply("Continue from where you stopped.")).catch(() => {});
  };
}

export function Interruption({ thread, replying }: { thread: Thread; replying: boolean }) {
  return !replying && thread.stopped?.by === "quit" && <Paused label="Interrupted" />;
}

export const Paused = ({ label }: { label: "Interrupted" | "Ran out of steps" }) => (
  <div className="tool-call ran-out">
    <div className="tool-call-head">
      {label === "Interrupted" ? <TriangleAlert size={13} className="interrupted-icon" /> : <CirclePause size={13} />}
      <span className="tool-call-title">{label}</span>
    </div>
  </div>
);
