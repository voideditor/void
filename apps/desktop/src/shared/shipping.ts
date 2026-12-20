/** What a task's Main agent may do with its work, and a step of it proposed for the user's yes (main/agent/shipping.ts). */

/** Each step has its own permission and proposal. */
export type GitStep = "commit" | "push" | "create_pr" | "merge_pr";

/** The title and Markdown description shown in the proposal. The Create PR preview omits the attribution footer. */
export type Proposal = {
  kind: "proposal";
  step: GitStep;
  title: string;
  description: string;
  base?: string | null;
  /** Short branch names. The remote is always origin. */
  push?: { source: string; destination: string };
  /** A commit proposal shows the exact message and paths for approval. */
  commit?: { message: string; files: string[] };
};

/** Whether the AI takes a step of its own accord, or asks first (a project's settings: GitHub instructions). */
export type GitAsk = "allow" | "ask";

/**
 * What the AI may do with a project's tasks' work (main/gitPermissions.ts): commit it (else it's left uncommitted for the
 * user), and push it; make pull requests (else its work's shipped by pushing), open them and merge them. Each step of its own
 * accord, or asked.
 */
export interface GitPermissions {
  commits: boolean;
  commit: GitAsk;
  push: GitAsk;
  prs: boolean;
  create: GitAsk;
  merge: GitAsk;
}

/** Initial settings for local projects and team defaults, before any explicit choices. */
export const DEFAULT_GIT_PERMISSIONS: GitPermissions = { commits: true, commit: "ask", push: "ask", prs: true, create: "ask", merge: "ask" };

/** The account, team and cloud project shown at the time of an edit. */
export interface GitScope {
  projectId: string;
  teamId: string;
  userId: string;
}
