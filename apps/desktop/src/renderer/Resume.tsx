import { CirclePause, TriangleAlert } from "lucide-react";
import { useMemo } from "react";
import { callText } from "../shared/spec";
import { interrupted, open as workLeft, savedLog, specOf, waitingFor } from "../shared/specState";
import type { Thread } from "../shared/types";
import { retryReply } from "./chat";
import type { useDraft } from "./chatDraft";

interface ResumeOptions {
  spec: boolean;
  replying: boolean;
  draft: Pick<ReturnType<typeof useDraft>, "busy" | "sending">;
  reply: (said: string) => Promise<void>;
  scroll: () => void;
}

/**
 * An interrupted chat continues with its saved partial reply in context. Before the first output,
 * ask for the outstanding reply directly so we don't send the user's prompt twice.
 */
export function useResume(thread: Thread, { spec, replying, draft, reply, scroll }: ResumeOptions) {
  const last = thread.messages.at(-1);
  const busy = replying || draft.busy;
  const stopped = thread.stopped?.by === "quit" || thread.stopped?.by === "you";
  const resumable = useMemo(() => {
    if (busy || !last || (!spec && !stopped && !last.ranOut)) return false;
    const log = savedLog(thread.messages);
    if (waitingFor(log)) return false;
    return !spec || (interrupted(thread.messages) && specOf(log, false).some(workLeft));
  }, [spec, busy, stopped, last, thread.messages]);
  if (!resumable) return;
  return () => {
    scroll();
    if (!spec && (!stopped || last?.role !== "assistant")) return retryReply(thread);
    const prompt = spec ? callText({ name: "keep going" }) : "Continue from where you stopped.";
    void draft.sending(() => reply(prompt)).catch(() => {});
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
