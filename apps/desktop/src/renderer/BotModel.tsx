import type { Effort, RepoReviewer } from "../shared/types";
import { ModelPicker } from "./ModelPicker";
import { setReviewerSettings, useAiSettings } from "./queries";

/**
 * A bot's model, at the foot of its Instructions tab, in its note (the user's call, Dec 18: "at the bottom near the description
 * only on the instructions page"): the model picker every box has, the model its reviews reply with, and that model's effort
 * and fast mode, saved as they're picked (a model picked, its own effort and fast mode). A bot is made with your default chat
 * model (the box's); one made before bots had their own replies with your default too, and says so.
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
  return <ModelPicker value={bot.model} chat={chat} onChange={(next) => setReviewerSettings(bot.id, { model: next })} onOpenSettings={onOpenSettings} />;
}
