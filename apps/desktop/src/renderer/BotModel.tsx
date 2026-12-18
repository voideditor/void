import type { Effort, RepoReviewer } from "../shared/types";
import { ModelPicker } from "./ModelPicker";
import { setReviewerSettings, useAiSettings } from "./queries";

/**
 * A bot's model, at its page's title bar's right where a task's facts are (the user's call, Dec 17: "should be able to select
 * a model idk where to put this but should choose most tasteful place"): the box's model picker, the model its reviews reply
 * with, and that model's effort and fast mode, saved as they're picked (a model picked, its own effort and fast mode). One
 * made before bots had their own says Session's model, as its reviews reply with their session's, till one's picked.
 */
export function BotModel({ bot, onOpenSettings }: { bot: RepoReviewer; onOpenSettings: () => void }) {
  const ai = useAiSettings();
  const model = bot.model ?? ai?.model;
  const save = (tuning: { effort?: Effort | undefined; fast?: boolean | undefined }) => model && setReviewerSettings(bot.id, { model, ...tuning });
  const chat = {
    effort: bot.effort,
    fast: bot.fast === true,
    onEffort: (effort: Effort) => save({ effort, fast: bot.fast }),
    onFast: (fast: boolean) => save({ effort: bot.effort, fast }),
  };
  return (
    <div className="task-facts">
      <ModelPicker value={bot.model} unset="Session's model" chat={chat} onChange={(next) => setReviewerSettings(bot.id, { model: next })} onOpenSettings={onOpenSettings} />
    </div>
  );
}
