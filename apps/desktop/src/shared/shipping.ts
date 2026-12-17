/** What a task's Swarm Manager may do with its work, and a step of it proposed for the user's yes (main/agent/shipping.ts). */

/** A step of shipping a task's work that the AI proposes (propose_push, propose_create_pr, propose_merge_pr). */
export type GitStep = "push" | "create_pr" | "merge_pr";

/**
 * A step the AI proposes, for the user's yes (docs/design.md, Asks): what it is ("Create a PR into main"), what it's about
 * (its branch and commits), and what it said of it; a pull request's title and description, as it'll open it.
 */
export type Proposal = { kind: "proposal"; step: GitStep; title: string; about: string; summary: string; pr?: { title: string; description: string } };

/** Whether the AI takes a step of its own accord, or asks first (a project's settings: AI GitHub instructions). */
export type GitAsk = "allow" | "ask";

/**
 * What the AI may do with a project's tasks' work (main/gitPermissions.ts): commit it (else it's left uncommitted for the
 * user), and push it; make pull requests (else its work's shipped by pushing), open them and merge them. Each step of its own
 * accord, or asked.
 */
export interface GitPermissions {
  commits: boolean;
  push: GitAsk;
  prs: boolean;
  create: GitAsk;
  merge: GitAsk;
}
