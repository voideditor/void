import type { PrReview, PrReviewer } from "../shared/prReviewers";
import { dataFile } from "./data";
import { agentsIn } from "./projectAgents";

/**
 * The projects' PR reviewers (pr-reviewers.json; docs/design.md, PR reviewers). Their reviews are read from
 * pull-request-reviews.json, which nothing writes yet: they're the cloud's to make.
 */
export const prReviewers = agentsIn<PrReviewer>("pr-reviewers.json");
export const prReviews = dataFile<PrReview[]>("pull-request-reviews.json", () => []);
