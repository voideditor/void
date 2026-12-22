import type { Effort, RepoReviewer, ReviewerTiming } from "../shared/types";
import { ModelPicker } from "./ModelPicker";
import { setReviewerSettings, setReviewerTiming, useAiSettings } from "./queries";
import { PillMenu } from "./RightClickMenu";
import { BotIcon } from "./ui/BotIcon";

const TIMINGS: { value: ReviewerTiming; label: string }[] = [
  { value: "pr", label: "Runs on each pull request or major change" },
  { value: "finish", label: "Runs when sessions finish" },
];

/**
 * When it's to run, first at the foot of its Instructions tab, its robot before it (the user's call, Dec 20: "a dropdown between
 * Runs when sessions finish vs Runs when pull request is created ... defaults to runs before each pull request"; Dec 21, the
 * default as a pull request review bot runs, but here: "on major changes/on prs ... instead of being triggered by gh action
 * its local", instructions alone), saved on the
 * bot as its other settings are. The Main agent, which runs review bots itself, reads it with list_reviewers as the user's
 * suggestion: what the user says in the chat, or a memory, goes over it.
 */
export function BotTiming({ bot }: { bot: RepoReviewer }) {
  const timing = bot.timing ?? "pr";
  const entries = TIMINGS.map(({ value, label }, i) => ({ label, key: String(i + 1), checked: value === timing, run: () => setReviewerTiming(bot.id, value) }));
  const text = TIMINGS.find((t) => t.value === timing)?.label ?? "";
  return <PillMenu label="When it runs" icon={<BotIcon color={undefined} size={14} />} text={text} entries={entries} />;
}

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
