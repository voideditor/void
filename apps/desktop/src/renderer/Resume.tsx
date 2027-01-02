import { CirclePause, TriangleAlert } from "lucide-react";
import { useEffect, useMemo } from "react";
import { wasCutOff } from "../shared/cutOff";
import { RESUME_WORDS, savedLog, waitingFor } from "../shared/messages";
import type { Thread } from "../shared/types";
import { retryReply, stoppedHere } from "./chat";
import type { useDraft } from "./chatDraft";
import { Said } from "./ui/ErrorPopups";

/**
 * The chat as its Stop here leaves it (stoppedHere), from the frame it's pressed: stopped by the user, Resume there, not once
 * its agent's ended its turn and it's saved so (the user's call, Dec 23: "stops and their subsequent behavior should appear to
 * happen instantly"). One stopped elsewhere (its parent agent's) is shown so once it's saved.
 */
export function useStoppedShown(thread: Thread, stopping: boolean): Thread {
  const byYou = stopping && !thread.stopped && stoppedHere.has(thread.id);
  useEffect(() => {
    if (!stopping) stoppedHere.delete(thread.id);
  }, [stopping, thread.id]);
  return useMemo(() => (byYou ? { ...thread, stopped: { at: thread.updatedAt, by: "you" } } : thread), [byYou, thread]);
}

interface ResumeOptions {
  replying: boolean;
  draft: Pick<ReturnType<typeof useDraft>, "busy" | "sending">;
  reply: (said: string) => Promise<void>;
  scroll: () => void;
}

/**
 * An interrupted chat continues with its saved partial reply in context. Before the first output,
 * ask for the outstanding reply directly so we don't send the user's prompt twice. One that failed goes on
 * in the reply it had begun, with nothing said. Not one waiting for its model after a quit (main/resumeAfterQuit.ts), which
 * goes on by itself once that's back, and only then can: another model picked, it waits no more, for Resume on that one.
 */
export function useResume(thread: Thread, { replying, draft, reply, scroll }: ResumeOptions) {
  const last = thread.messages.at(-1);
  const busy = replying || draft.busy || !!thread.failed?.model;
  const stopped = thread.stopped?.by === "quit" || thread.stopped?.by === "you";
  const cutOff = stopped || !!thread.failed;
  const resumable = useMemo(() => {
    if (busy || !last || (!cutOff && !last.ranOut)) return false;
    return !waitingFor(savedLog(thread.messages));
  }, [busy, cutOff, last, thread.messages]);
  if (!resumable) return;
  return () => {
    scroll();
    if (!stopped || last?.role !== "assistant") return retryReply(thread);
    void draft.sending(() => reply(RESUME_WORDS)).catch(() => {});
  };
}

/**
 * A chat's last reply cut off (docs/design.md, Interrupted), at its end till it goes on: by the app quitting, or by failing, with
 * why: its agent's or provider's own words (where in Settings they send the user, a link), or that the connection was lost. Not
 * one being stopped, stopped from the frame it's pressed, though the quit it was to go on after cut it off (main/keptAsks.ts
 * stopWaiting).
 */
export function Interruption({ thread, replying, stopping }: { thread: Thread; replying: boolean; stopping: boolean }) {
  const { failed } = thread;
  if (replying || stopping || !wasCutOff(thread)) return null;
  const why = failed?.offline && !failed.model ? "connection lost" : failed?.why.trim();
  return <Paused label="Interrupted" {...(why && { why })} />;
}

export const Paused = ({ label, why }: { label: "Interrupted" | "Ran out of steps"; why?: string }) => (
  <div className="tool-call ran-out">
    <div className="tool-call-head">
      {label === "Interrupted" ? <TriangleAlert size={13} className="interrupted-icon" /> : <CirclePause size={13} />}
      {why === undefined ? (
        <span className="tool-call-title">{label}</span>
      ) : (
        <span className="interrupted-why">
          {label}: <Said message={why} />
        </span>
      )}
    </div>
  </div>
);
