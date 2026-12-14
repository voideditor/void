import { queryOptions, useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { ChevronLeft, LoaderCircle } from "lucide-react";
import { useMemo } from "react";
import type { Review, ReviewRun } from "../shared/types";
import { api } from "./api";
import { reviewerIcon } from "./ChatTabs";
import { Markdown } from "./Markdown";
import { queryClient } from "./queries";
import { RightClickMenus } from "./RightClickMenu";
import { MessageList } from "./ThreadView";
import { ago } from "./time";

/** A review's chat as saved: read again once it's done (its verdict in, its reply saved), as it stays from then on. */
const chatQuery = (run: ReviewRun) => queryOptions({ queryKey: ["review-chat", run.id, run.review.state], queryFn: () => api.reviewChat(run.id) });

/** A run's review chat, read ahead (as its row's pointed at), so it shows whole as it's opened. */
export const readRun = (run: ReviewRun) => void queryClient.prefetchQuery(chatQuery(run));

/** What a run's row says: its verdict, its reviewer (`name`: on a bot's page, its task's), the commit, and when. */
export function RunLine({ run, name = run.reviewer }: { run: ReviewRun; name?: string }) {
  return (
    <>
      {reviewerIcon(run.review)}
      <span className="label">{name}</span>
      <span className="list-detail">{`${run.commit.sha.slice(0, 7)} ${run.commit.subject}`}</span>
      <span className="list-time">{ago(run.at, true)}</span>
    </>
  );
}

/**
 * A task's Past Reviews (docs/design.md, Past Reviews), in its chat's place: its PR reviewers' runs, newest first; one
 * picked (`shown`), what it found and its review chat, only to read. A run's chat is read as its row's pointed at, so it
 * shows whole as it's picked.
 */
export function PastReviews({ runs, shown, onShow }: { runs: ReviewRun[]; shown: string | null; onShow: (run: string | null) => void }) {
  const picked = runs.find((r) => r.id === shown);
  if (picked) return <ReviewChat key={picked.id} run={picked} onBack={() => onShow(null)} />;
  return (
    <div className="messages past-reviews">
      <div className="messages-inner past-reviews-list">
        {runs.map((run) => (
          <button key={run.id} type="button" className="list-item past-review" data-run={run.id} onPointerEnter={() => readRun(run)} onFocus={() => readRun(run)} onClick={() => onShow(run.id)}>
            <RunLine run={run} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** A review, only to read: back to the list and what its row says; what it found; then its chat (the commit and its files, what it read). */
function ReviewChat({ run, onBack }: { run: ReviewRun; onBack: () => void }) {
  const { data } = useQuery(chatQuery(run));
  const messages = useMemo((): UIMessage[] => (data ?? []).map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })), [data]);
  return (
    <div className="thread past-review-chat" data-run={run.id}>
      <div className="messages">
        <RightClickMenus>
          <div className="messages-inner">
            <div className="past-review-head">
              <button type="button" className="icon-button" aria-label="Back to Past Reviews" onClick={onBack}><ChevronLeft size={16} /></button>
              <div className="past-review-run">
                <RunLine run={run} />
              </div>
            </div>
            <Found review={run.review} />
            <MessageList messages={messages} />
          </div>
        </RightClickMenus>
      </div>
      {data === undefined && (
        <div className="page-loading" role="status" aria-label="Reading it">
          <LoaderCircle size={14} className="spin" />
        </div>
      )}
    </div>
  );
}

/** Its verdict's line: what it found, in a line; canceled, why. None given, none. */
function foundLine(review: Review): string | null {
  if (review.state === "passed" || review.state === "failed") return review.summary;
  return review.state === "canceled" ? "Canceled: a newer commit was created" : null;
}

/** Its verdict's line, and for a fail, all it found (finish_review's): a block. None given, nothing. */
function Found({ review }: { review: Review }) {
  const line = foundLine(review);
  if (line === null) return null;
  return (
    <section className="block past-review-found" data-verdict={review.state}>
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
