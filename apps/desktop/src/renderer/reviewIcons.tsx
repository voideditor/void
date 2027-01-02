import { Search, SearchAlert, SearchCheck, SearchSlash, SearchX, type LucideIcon } from "lucide-react";
import type { ReactElement } from "react";
import type { RepoReviewer, Review } from "../shared/types";
import { botError, isError } from "../shared/reviewRuns";
import { useAppState } from "./queries";
import { Tip } from "./Tip";
import { ActivityDot, IconIn, InterruptedIcon } from "./stateIcons";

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
  // It couldn't review at all: an interrupted chat's ⚠ (Andrew's call, Jan 1).
  if (review && isError(review)) return <IconIn className="reviewer-icon state-icon" data-verdict="error" shows="error" icon={<InterruptedIcon label="Error" />} />;
  const [Icon, label] = VERDICTS[verdict];
  return <IconIn className="reviewer-icon state-icon" data-verdict={verdict} role={label ? "img" : undefined} aria-label={label} shows={verdict} icon={<Icon size={14} aria-hidden />} />;
}


const useBotError = (botId: string) => botError(useAppState()?.reviewRuns ?? [], botId);
const Why = ({ why, children }: { why: string; children: ReactElement }) => <Tip label={<bdi>{why.slice(0, 600)}</bdi>}>{children}</Tip>;

/**
 * ⚠ where a session's state is, on a PR bot's board row and its sidebar row, while it can't review (botError), till one of its reviews
 * works, its tooltip why: the mark an interrupted chat has (Andrew's call, Jan 1). Else its place, blank.
 */
export function BotState({ botId, className }: { botId: string; className: string }) {
  const error = useBotError(botId);
  const mark = <IconIn className={className} shows={error ? "error" : ""} icon={error ? <InterruptedIcon label="Can’t review" /> : null} />;
  return error ? <Why why={error.why}>{mark}</Why> : mark;
}

/** Its name on its sidebar row, whose ⋯ takes its ⚠'s place under the pointer: why it can't review is its name's tooltip there too. */
export function BotName({ bot }: { bot: RepoReviewer }) {
  const error = useBotError(bot.id);
  return error ? <Why why={error.why}><span>{bot.name}</span></Why> : bot.name;
}
