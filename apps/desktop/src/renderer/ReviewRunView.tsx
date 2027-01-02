import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { Collapsible } from "radix-ui";
import { useMemo } from "react";
import { asTyped } from "../shared/instructions";
import { isError, reviewSaid } from "../shared/reviewRuns";
import type { Review, ReviewRun } from "../shared/types";
import { api } from "./api";
import { reviewerIcon } from "./reviewIcons";
import { Markdown } from "./Markdown";
import { queryClient, useAppState } from "./queries";
import { RunView } from "./RunView";
import { MessageList } from "./ThreadView";
import { Caret } from "./ui/Caret";
import { Said } from "./ui/ErrorPopups";

/** A review's chat as saved: read again as it's stopped, and once it's done (its verdict in, its reply saved), as it stays from then on. */
const chatQuery = (run: ReviewRun) => queryOptions({ queryKey: ["review-chat", run.id, run.review.state, run.ending === true], queryFn: () => api.reviewChat(run.id) });
/** A review's chat read before its page shows (its card reached, then clicked), so it shows whole. */
export const readRun = (run: ReviewRun) => queryClient.ensureQueryData(chatQuery(run));

/**
 * A review's run in the Background tab (A run) and a bot's Transcript, only to read: its chat from its first message (the commit
 * and its files it was given, as Void's: SentByVoid), what it read; no line over it (the user's call, Dec 17); and at its end,
 * where it ends, its Verdict. Opened at its top, not its Verdict (the user's call, Dec 18: "start at the top").
 */
export function ReviewRunView({ id, cwd, onOpenFile }: { id: string; cwd: string | null; onOpenFile: (file: string, line: number | null) => void }) {
  const run = useAppState()?.reviewRuns.find((r) => r.id === id);
  const { data } = useQuery({ ...chatQuery(run ?? NO_RUN), enabled: !!run, placeholderData: keepPreviousData });
  // Its first message is the app's own to its bot (prBotRuns.ts begin): drawn apart, as Void's (SentByVoid); the rest as a chat's.
  const { asked, messages } = useMemo(() => {
    const all = (data ?? []).map((m): UIMessage => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] }));
    const first = all[0];
    if (first?.role !== "user") return { asked: null, messages: all };
    return { asked: first.parts.map((part) => (part.type === "text" ? part.text : "")).join(""), messages: all.slice(1) };
  }, [data]);
  if (!run) return null;
  return (
    <RunView cwd={cwd} onOpenFile={onOpenFile} loading={data === undefined} fromTop>
      {asked !== null && <SentByVoid run={run} asked={asked} />}
      <MessageList messages={messages} />
      <Verdict review={run.review} />
    </RunView>
  );
}

/**
 * A review's first message, the app's own to its bot, drawn as the app's, not as yours (the user's call, Dec 19, version 5:
 * "it should either show the user message differently since ... that doesn't really make sense"): where a message of yours
 * is, outlined, not filled, its words --muted, "Sent by Void" under its edge; what it asked in plain words, the commit
 * named as the Runs rows name it ("Review Commit: <sha>", the user's call, Dec 19: "this should say Review Commit:
 * 65cba49, ...") and its subject, then what it changed, without the tools the bot was told to use (still sent to it, as
 * they were); then the instructions it was asked against ("should also list instructions here"), as they were as it began,
 * kept with its run (InstructionsFile), never its bot's now ("this should say the instructions AT THE TIME OF REVIEW, not at
 * the current time"): a run from before runs kept them, none. All of it selectable (styles.css).
 */
function SentByVoid({ run, asked }: { run: ReviewRun; asked: string }) {
  const changed = changedOf(asked);
  const instructions = asTyped(run.instructions ?? "").trim();
  return (
    <div className="void-message">
      <div className="message void-message-said">
        <span className="void-message-ask">
          Review {run.pr ? `#${run.pr.number}, “${run.pr.title}”, at ` : "Commit: "}{run.commit.sha.slice(0, 7)}, against your instructions.
        </span>
        {changed && (
          <span className="void-message-files">
            {/* Its lines after it, a side with none left out (docs/design.md, Line counts). */}
            {changed.name}
            {changed.added > 0 && <> <span className="void-message-added">+{changed.added}</span></>}
            {changed.removed > 0 && <> <span className="void-message-removed">−{changed.removed}</span></>}
          </span>
        )}
        {instructions && <InstructionsFile text={instructions} />}
      </div>
      <span className="void-message-from">Sent by Void</span>
    </div>
  );
}

/**
 * The instructions it was asked against, in its first message, as a file's line, Instructions.md, closed at first, as a
 * tool call's line is (the user's call, Dec 19: "an expandable/collapsible thing ... starts collapsed and says
 * Instructions.md"; "instructions should be in the bubble"); opened, as typed.
 */
function InstructionsFile({ text }: { text: string }) {
  return (
    <Collapsible.Root className="tool-call void-message-instructions">
      <Collapsible.Trigger className="tool-call-head">
        <span className="tool-call-title">Instructions.md</span>
        <Caret />
      </Collapsible.Trigger>
      <Collapsible.Content className="tool-call-body">
        <p className="void-message-instructions-text">{text}</p>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

/**
 * What a review's first message says its commit changed (git's --stat, status.ts commitFiles): its one file's path, or how
 * many files, and the lines added and removed; none said (it changed no file), nothing.
 */
function changedOf(asked: string): { name: string; added: number; removed: number } | null {
  const total = /(\d+) files? changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?/.exec(asked);
  if (!total) return null;
  const count = Number(total[1]);
  const only = count === 1 ? /^\s*(\S.*?)\s+\|\s/m.exec(asked)?.[1] : undefined;
  return { name: only ?? `${count} files`, added: Number(total[2] ?? 0), removed: Number(total[3] ?? 0) };
}

/** For a run that's gone (its task deleted): a query that's never made. */
const NO_RUN: ReviewRun = { id: "", reviewerId: "", reviewer: "", projectId: "", task: null, commit: { sha: "", subject: "" }, review: { state: "none" }, at: 0, chat: "" };

/** How each verdict came out, as its block says it. */
const OUTCOME: Partial<Record<Review["state"], string>> = { passed: "Passed", warned: "Warning", failed: "Failed", canceled: "Canceled", none: "None" };

/**
 * Its verdict, at the end of its chat, where the review ends (the user's call, Dec 17: "indicate it is the verdict"): a block
 * saying so (its verdict's magnifier, Verdict, and how it came out in its color), then what it found, a fail's all of it;
 * canceled, or failed before it gave one, why. Still reviewing, or ended with nothing to say, nothing.
 */
function Verdict({ review }: { review: Review }) {
  const outcome = isError(review) ? "Error" : OUTCOME[review.state];
  if (!outcome || (review.state === "none" && !review.why)) return null;
  const canceled = review.state === "canceled" && review.by === "you" ? "Canceled by you" : "Canceled due to a newer commit";
  const said = review.state === "canceled" ? canceled : reviewSaid(review);
  return (
    <section className="review-verdict" data-verdict={review.state} aria-label="Verdict">
      {/* "Verdict:", then how it came out: its word and icon together, as a status is everywhere (the user's call, Dec 18), its
          icon after it, rightmost (Dec 24: "status indicator dot everywhere should ALWAYS be on rhs rightmost part"). */}
      <div className="review-verdict-head">
        <span className="review-verdict-label">Verdict:</span>
        <span className="review-verdict-outcome">
          {outcome}
          {reviewerIcon(review)}
        </span>
      </div>
      {/* Why there's none as a chat says why its reply failed: whole, where in Settings it sends you a link (Resume.tsx). */}
      {said && (review.state === "none" ? <p className="review-verdict-said why"><Said message={said} /></p> : <p className="review-verdict-said">{said}</p>)}
      {"critique" in review && review.critique && <Markdown text={review.critique} />}
    </section>
  );
}
