import type { ProjectAgent } from "./projectAgents";

/**
 * A PR reviewer (docs/design.md, PR reviewers): it checks every pull request in its project by its instructions, in the cloud,
 * so it has no sessions here. Nothing runs one yet.
 */
export type PrReviewer = ProjectAgent;

/** A PR reviewer's review of a pull request. Nothing makes one yet: those there are, are the demo's (scripts/demo.js). */
export interface PrReview {
  id: string;
  reviewerId: string;
  projectId: string;
  number: number;
  title: string;
  url: string;
  state: "running" | "passed" | "failed";
  /** What it found, in a line. */
  summary?: string;
  at: number;
}
