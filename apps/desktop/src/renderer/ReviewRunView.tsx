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
import { ago } from "./time";

/** A review's chat as saved: read again once it's done (its verdict in, its reply saved), as it stays from then on. */
const chatQuery = (run: ReviewRun) => queryOptions({ queryKey: ["review-chat", run.id, run.review.state], queryFn: () => api.reviewChat(run.id) });
/** A review's chat read before its page shows (its card reached, then clicked), so it shows whole. */
export const readRun = (run: ReviewRun) => queryClient.ensureQueryData(chatQuery(run));

/** A review's run in the Background tab (A run), only to read: its verdict and commit, what it found, then its chat (the commit's changes, what it read). */
export function ReviewRunView({ id, cwd, onOpenFile }: { id: string; cwd: string | null; onOpenFile: (file: string, line: number | null) => void }) {
  const run = useAppState()?.reviewRuns.find((r) => r.id === id);
  const { data } = useQuery({ ...chatQuery(run ?? NO_RUN), enabled: !!run });
  const messages = useMemo((): UIMessage[] => (data ?? []).map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })), [data]);
  if (!run) return null;
  // Under its page's crumb (Running › its bot), which names it: its verdict, the commit, and when.
  const head = (
    <>
      {reviewerIcon(run.review)}
      <span className="label">{`${run.commit.sha.slice(0, 7)} ${run.commit.subject}`}</span>
      <span className="list-time">{ago(run.at, true)}</span>
    </>
  );
  return (
    <RunView head={head} cwd={cwd} onOpenFile={onOpenFile} loading={data === undefined}>
      <Found review={run.review} />
      <MessageList messages={messages} openCalls />
    </RunView>
  );
}

/** For a run that's gone (its task deleted): a query that's never made. */
const NO_RUN: ReviewRun = { id: "", reviewerId: "", reviewer: "", projectId: "", task: "", commit: { sha: "", subject: "" }, review: { state: "none" }, at: 0, chat: "" };

/** Its verdict's line: what it found, in a line; canceled, why. None given, none. */
function foundLine(review: Review): string | null {
  if (review.state === "passed" || review.state === "failed") return review.summary;
  return review.state === "canceled" ? "Canceled due to a newer commit" : null;
}

/** Its verdict's line, and for a fail, all it found (finish_review's): a block. None given, nothing. */
function Found({ review }: { review: Review }) {
  const line = foundLine(review);
  if (line === null) return null;
  return (
    <section className="block review-found" data-verdict={review.state}>
      <div className="block-head">
        {reviewerIcon(review)}
        <span className="label">{line}</span>
      </div>
      {review.state === "failed" && review.critique && (
        <div className="block-body">
          <Markdown text={review.critique} />
        </div>
      )}
    </section>
  );
}
