import clsx from "clsx";
import { GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft } from "lucide-react";
import type { PullRequestState, PullRequestSummary } from "../shared/types";

/** How GitHub draws a pull request's state: open (green), draft (gray), merged (purple) or closed (red). */
const LOOKS = {
  open: { icon: GitPullRequest, label: "Open" },
  draft: { icon: GitPullRequestDraft, label: "Draft" },
  merged: { icon: GitMerge, label: "Merged" },
  closed: { icon: GitPullRequestClosed, label: "Closed" },
};
const STATES: Record<PullRequestState, keyof typeof LOOKS> = { OPEN: "open", MERGED: "merged", CLOSED: "closed" };

export function pullRequestState(pr: Pick<PullRequestSummary, "state" | "isDraft">) {
  const state = pr.state === "OPEN" && pr.isDraft ? "draft" : STATES[pr.state];
  return { state, ...LOOKS[state] };
}

export function PullRequestIcon({ pr, size = 14 }: { pr: Pick<PullRequestSummary, "state" | "isDraft">; size?: number }) {
  const { icon: Icon, state, label } = pullRequestState(pr);
  return <Icon size={size} className={clsx("pr-icon", state)} aria-label={label} />;
}
