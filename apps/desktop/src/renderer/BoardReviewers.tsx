import { CircleCheck, CircleX } from "lucide-react";
import type { Bot, PrReview } from "../shared/types";
import { NameInput } from "./NameInput";
import { MoreMenu, RightClickMenu, type MenuEntry } from "./RightClickMenu";
import { ActivityDot, BotIcon } from "./stateIcons";
import { since } from "./TaskRow";
import { useNow } from "./clock";
import { NameIn } from "./ui/NameIn";

const VERDICT: Record<PrReview["state"], string> = { running: "Reviewing", passed: "Passed", failed: "Failed" };

/** A review's verdict: a green check, a red cross, or the at-work dot a session has while it reviews. */
export function VerdictIcon({ state }: { state: PrReview["state"] }) {
  const Icon = state === "passed" ? CircleCheck : CircleX;
  return (
    <span className="verdict-icon" data-verdict={state} role="img" aria-label={VERDICT[state]}>
      {state === "running" ? <ActivityDot activity="running" /> : <Icon size={14} aria-hidden />}
    </span>
  );
}

/** A reviewer's reviews, newest first. */
export const reviewsOf = (reviews: readonly PrReview[], bot: Bot): PrReview[] => reviews.filter((r) => r.botId === bot.id).sort((a, b) => b.at - a.at);

/**
 * A PR reviewer on the board (docs/design.md, PR Reviewers), a row in a session's columns: its robot where a session's dot is,
 * its name, then its latest review (its verdict, and which pull request) and when. Clicked, its page.
 */
export function ReviewerRow({ bot, place, latest, menu, renaming, onRenamed, onOpen }: { bot: Bot; place: string | null; latest: PrReview | undefined; menu: MenuEntry[]; renaming: boolean; onRenamed: (name: string | null) => void; onOpen: () => void }) {
  const now = useNow();
  return (
    <RightClickMenu entries={menu}>
      <div
        className="list-item bot-row"
        role="button"
        tabIndex={0}
        data-key={bot.id}
        data-bot={bot.name}
        // React passes its menus' clicks up to it, though they're not in it: only a click on it, not on a button, opens it.
        onClick={(e) => !renaming && e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest("button") && onOpen()}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
          e.preventDefault();
          onOpen();
        }}
      >
        <span className="task-state">
          <BotIcon size={14} className="bot-icon" aria-hidden />
        </span>
        <span className="task-title">
          {renaming ? <NameInput className="row-input" label="Name" value={bot.name} onDone={onRenamed} /> : <NameIn id={bot.id} className="label" text={bot.name} />}
          {latest && (
            <span className="bot-latest">
              <VerdictIcon state={latest.state} />
              <span className="label">{latest.title}</span>
              <span>#{latest.number}</span>
            </span>
          )}
          {place && <span className="task-place">{place}</span>}
        </span>
        <span className="task-time">{latest && since(latest.at, now)}</span>
        <span className="row-buttons task-more">
          <MoreMenu entries={menu} align="end" />
        </span>
      </div>
    </RightClickMenu>
  );
}
