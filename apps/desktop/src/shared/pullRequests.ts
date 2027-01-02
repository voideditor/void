/** A worktree's git state, and its pull requests as GitHub has them (re-exported from shared/types.ts). */

/**
 * - unmerged: the branch has commits no other branch has
 * - pr-open: a pull request for the branch is open
 * - merged: its commits are in another branch (not a review's, at the commit it reviews), or its pull request was merged
 * - none: the default branch, a detached HEAD, or a branch with no commits of its own
 */
export type MergeState = "none" | "unmerged" | "pr-open" | "merged";

export interface WorktreeStatus {
  /** Uncommitted lines (staged, unstaged and untracked) added and removed. */
  added: number;
  removed: number;
  /**
   * Its lines since its work started, committed or not (docs/design.md, Line counts: main/status.ts startOf): what the Changes
   * tab's All changes shows, and what New tab's Changes says.
   */
  total: { added: number; removed: number };
  /** Those of its uncommitted lines that are its own work, not an agent's copy of its task's: what its tab and its row say. */
  open: { added: number; removed: number };
  merge: MergeState;
  /** Its branch is on origin as it is here: nothing of its commits left to push. False for one never pushed, or with no origin. */
  pushed: boolean;
  /** When its branch was pushed from this computer (its remote branch's log), and which, newest first; its earlier branches' too. */
  pushes: { at: number; branch: string }[];
  pr?: { number: number; url: string };
  /** Pull requests from its branch, and its earlier ones (Worktree.past), since the worktree was made, newest first. */
  prs: PullRequestSummary[];
  /** When it last saw work, in ms: its latest commit, or when it was made if that's later. */
  activeAt: number;
}

export type PullRequestState = "OPEN" | "CLOSED" | "MERGED";

/** A pull request on GitHub, as listed. */
export interface PullRequestSummary {
  number: number;
  title: string;
  url: string;
  state: PullRequestState;
  isDraft: boolean;
  /** Its author's login. */
  author: string;
  headRefName: string;
  /** The branch it goes into, or went; "", not known. */
  baseRefName: string;
  createdAt: number;
  /** When it was merged; 0, not merged (or not known). */
  mergedAt: number;
  /** When it was closed, merged or not; 0, open (or not known). */
  closedAt: number;
  /** Its lines added and removed, as listed; not known, none. */
  additions?: number | undefined;
  deletions?: number | undefined;
}

/** A pull request as its page on GitHub shows it. */
export interface PullRequestDetails extends PullRequestSummary {
  body: string;
  additions: number;
  deletions: number;
  /** Its comments and reviews, oldest first. */
  conversation: PullRequestComment[];
  /** Comments on lines of its changes, oldest first. */
  reviewComments: ReviewComment[];
  /** Its changes, as a unified diff; empty when `diffError` says why there's none. */
  diff: string;
  diffError?: string;
}

export interface PullRequestComment {
  id: string;
  /** What a link to it ends in ("issuecomment-1"); none for a review. */
  anchor?: string;
  author: string;
  body: string;
  createdAt: number;
  /** For a review: what it said of the changes. */
  review?: "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED";
}

/** Which version of a line a comment is on: the old one (a removed line) or the new one. */
export type DiffSide = "LEFT" | "RIGHT";

export interface ReviewComment {
  id: number;
  path: string;
  /** The line it's on; null once the code under it has changed (outdated). */
  line: number | null;
  side: DiffSide;
  author: string;
  body: string;
  createdAt: number;
  /** The comment its thread starts with, for a reply. */
  inReplyTo?: number;
}

/** A comment on a line of a pull request, kept on this computer until the review is submitted. */
export interface PendingComment {
  id: string;
  path: string;
  line: number;
  side: DiffSide;
  body: string;
}
