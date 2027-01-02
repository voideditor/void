import { Search, SearchAlert, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import type { Review } from "../shared/types";
import { ActivityDot, IconIn } from "./stateIcons";

/**
 * A PR review's verdict (Running, a PR review's Runs): a magnifier, checked once it passed the commit, marked with a "!" once it passed it
 * with a warning (the user's call, Dec 31), crossed once it failed it, slashed once it's canceled (a newer commit came); while it reviews,
 * the at-work dot a session's row has, in an icon's room
 * (the user's call, Dec 22: "can we use the same pulsing loader for in-progress items that we use in the left sidebar").
 * Its place (IconIn) says which, and its words: where its row stays as it ends (a PR review's Runs), its verdict in the dot's place at once.
 */
const VERDICTS: Record<Exclude<Review["state"], "running">, [LucideIcon, string?]> = { none: [Search], passed: [SearchCheck, "Passed"], warned: [SearchAlert, "Warning"], failed: [SearchX, "Failed"], canceled: [SearchSlash, "Canceled"] };
export function reviewerIcon(review: Review | undefined) {
  const verdict = review?.state ?? "none";
  if (verdict === "running") return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} shows={verdict} icon={<ActivityDot activity="running" />} />;
  const [Icon, label] = VERDICTS[verdict];
  return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} role={label ? "img" : undefined} aria-label={label} shows={verdict} icon={<Icon size={14} aria-hidden />} />;
}

