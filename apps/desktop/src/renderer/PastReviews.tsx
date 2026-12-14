import { queryOptions, useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import clsx from "clsx";
import { useMemo } from "react";
import type { Review, ReviewRun } from "../shared/types";
import { api } from "./api";
import { reviewerIcon } from "./ChatTabs";
import { Markdown } from "./Markdown";
import { queryClient, useAppState } from "./queries";
import { RunView } from "./RunView";
import { MessageList } from "./ThreadView";
import { ago } from "./time";
import { BotIcon, botColor } from "./ui/BotIcon";

/** A review's chat as saved: read again once it's done (its verdict in, its reply saved), as it stays from then on. */
const chatQuery = (run: ReviewRun) => queryOptions({ queryKey: ["review-chat", run.id, run.review.state], queryFn: () => api.reviewChat(run.id) });

/** A run's review chat, read ahead (as its row's pointed at), so it shows whole as it's opened. */
export const readRun = (run: ReviewRun) => void queryClient.prefetchQuery(chatQuery(run));

/**
 * What a run's row says: its verdict, its bot (its robot by its name: Bot icon), the commit, and when; on a bot's page (`task`),
 * its task's title in its bot's place.
 */
export function RunLine({ run, task }: { run: ReviewRun; task?: string }) {
  const bots = useAppState()?.repoReviewers ?? [];
  return (
    <>
      {reviewerIcon(run.review)}
      {task === undefined && <BotIcon color={botColor(run.reviewerId, bots)} />}
      <span className="label">{task ?? run.reviewer}</span>
      <span className="list-detail">{`${run.commit.sha.slice(0, 7)} ${run.commit.subject}`}</span>
      <span className="list-time">{ago(run.at, true)}</span>
    </>
  );
}

/**
 * A task's Past Reviews (docs/design.md, Past Reviews), in its chat's place: its PR reviewers' runs, newest first, each opening
 * in the side column's Running tab (A run), the one open there picked out (`open`). A run's chat is read as its row's pointed at, so it
 * shows whole as it opens.
 */
export function PastReviews({ runs, open, onOpen }: { runs: ReviewRun[]; open: string | null; onOpen: (run: string) => void }) {
  return (
    <div className="messages past-reviews">
      <div className="messages-inner past-reviews-list">
        {runs.map((run) => (
          <button key={run.id} type="button" className={clsx("list-item past-review", run.id === open && "selected")} data-run={run.id} onPointerEnter={() => readRun(run)} onFocus={() => readRun(run)} onClick={() => onOpen(run.id)}>
            <RunLine run={run} />
          </button>
        ))}
      </div>
    </div>
  );
}

/** A review's run in the Running tab (A run), only to read: its verdict and commit, what it found, then its chat (the commit's changes, what it read). */
export function ReviewRunView({ id, cwd, onOpenFile }: { id: string; cwd: string | null; onOpenFile: (file: string, line: number | null) => void }) {
  const run = useAppState()?.reviewRuns.find((r) => r.id === id);
  const { data } = useQuery({ ...chatQuery(run ?? NO_RUN), enabled: !!run });
  const messages = useMemo((): UIMessage[] => (data ?? []).map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })), [data]);
  if (!run) return null;
  // Under its page's crumb (Background › its bot), which names it: its verdict, the commit, and when.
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
