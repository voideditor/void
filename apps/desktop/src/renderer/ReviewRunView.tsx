import { queryOptions, useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useMemo } from "react";
import type { Review, ReviewRun } from "../shared/types";
import { api } from "./api";
import { reviewerIcon } from "./ChatTabs";
import { Markdown } from "./Markdown";
import { queryClient, useAppState } from "./queries";
import { RunView } from "./RunView";
import { MessageList } from "./ThreadView";

/** A review's chat as saved: read again once it's done (its verdict in, its reply saved), as it stays from then on. */
const chatQuery = (run: ReviewRun) => queryOptions({ queryKey: ["review-chat", run.id, run.review.state], queryFn: () => api.reviewChat(run.id) });
/** A review's chat read before its page shows (its card reached, then clicked), so it shows whole. */
export const readRun = (run: ReviewRun) => queryClient.ensureQueryData(chatQuery(run));

/**
 * A review's run in the Background tab (A run), only to read: its chat from its first message (the commit and its files it was
 * given), what it read; no line over it (the user's call, Dec 17); and at its end, where it ends, its Verdict. Opened at its
 * top, not its Verdict (the user's call, Dec 18: "start at the top").
 */
export function ReviewRunView({ id, cwd, onOpenFile }: { id: string; cwd: string | null; onOpenFile: (file: string, line: number | null) => void }) {
  const run = useAppState()?.reviewRuns.find((r) => r.id === id);
  const { data } = useQuery({ ...chatQuery(run ?? NO_RUN), enabled: !!run });
  const messages = useMemo((): UIMessage[] => (data ?? []).map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })), [data]);
  if (!run) return null;
  return (
    <RunView cwd={cwd} onOpenFile={onOpenFile} loading={data === undefined} fromTop>
      <MessageList messages={messages} openCalls />
      <Verdict review={run.review} />
    </RunView>
  );
}

/** For a run that's gone (its task deleted): a query that's never made. */
const NO_RUN: ReviewRun = { id: "", reviewerId: "", reviewer: "", projectId: "", task: "", commit: { sha: "", subject: "" }, review: { state: "none" }, at: 0, chat: "" };

/** How each verdict came out, as its block says it. */
const OUTCOME: Partial<Record<Review["state"], string>> = { passed: "Passed", failed: "Failed", canceled: "Canceled" };

/**
 * Its verdict, at the end of its chat, where the review ends (the user's call, Dec 17: "indicate it is the verdict"): a block
 * saying so (its verdict's magnifier, Verdict, and how it came out in its color), then what it found, a fail's all of it;
 * canceled, why. Still reviewing, nothing yet.
 */
function Verdict({ review }: { review: Review }) {
  const outcome = OUTCOME[review.state];
  if (!outcome) return null;
  const said = review.state === "passed" || review.state === "failed" ? review.summary : "Canceled due to a newer commit";
  return (
    <section className="review-verdict" data-verdict={review.state} aria-label="Verdict">
      {/* "Verdict:", then how it came out: its icon and word together, as a status is everywhere (the user's call, Dec 18). */}
      <div className="review-verdict-head">
        <span className="review-verdict-label">Verdict:</span>
        <span className="review-verdict-outcome">
          {reviewerIcon(review)}
          {outcome}
        </span>
      </div>
      {said && <p className="review-verdict-said">{said}</p>}
      {review.state === "failed" && review.critique && <Markdown text={review.critique} />}
    </section>
  );
}
