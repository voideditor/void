import { useQuery } from "@tanstack/react-query";
import { ChevronDown, GitPullRequest } from "lucide-react";
import type { Effort, RepoReviewer } from "../shared/types";
import { api } from "./api";
import { ModelPicker } from "./ModelPicker";
import { PrRulePill } from "./PrRule";
import { setReviewerRule, setReviewerSettings, useAiSettings } from "./queries";
import { Dropdown, type MenuEntry } from "./RightClickMenu";
import { showError } from "./ui/ErrorPopups";

/**
 * Which pull requests it reviews, first at the foot of its Instructions tab (docs/design.md, PR bots): a pull request's icon before
 * it, as its row's mark on its board has (14, as a pill's icon is, in the line's --muted).
 */
export const BotTrigger = ({ bot }: { bot: RepoReviewer }) => <PrRulePill align="start" icon={<GitPullRequest size={14} />} rule={bot.rule} projectId={bot.projectId} onChange={(rule) => setReviewerRule(bot.id, rule)} />;

/**
 * Review PR, at its title bar's right (the user's call, Dec 26: "can also manually trigger if really want"), its words saying what it
 * does and its caret that it's a menu ("▶ Run" till Dec 31, a play button whose effect couldn't be told: his rule, no floating play
 * buttons): its project's open pull requests, anyone's; one picked, reviewed now, its Runs shown (`onRun`). Never off (his rule, Dec 15:
 * "disabling ... is shit ux"): with nothing to check by yet, its one entry is Write instructions, which takes you to them (`onWrite`).
 */
export function RunBot({ bot, onRun, onWrite }: { bot: RepoReviewer; onRun: () => void; onWrite: () => void }) {
  // Asked of GitHub only as its menu opens.
  const { data, isError, refetch } = useQuery({ queryKey: ["open-prs", bot.projectId], queryFn: () => api.openPullRequests(bot.projectId), enabled: false });
  const none = isError ? "Couldn’t reach GitHub" : "No open pull requests";
  const written = bot.instructions.trim() !== "";
  const run = (number: number) => {
    onRun();
    api.runPrBot(bot.id, number).catch((err: unknown) => showError("Couldn’t run the PR bot", err));
  };
  // Each as its tab and the history menu name a pull request (Mathew's call, Dec 31, "basically always"): its title, then its number,
  // faint (`tag`), the title cut short first.
  const prs: MenuEntry[] = data?.length ? data.map(({ number, title, url }) => ({ id: url, label: title, tag: `#${number}`, run: () => run(number) })) : [{ empty: data || isError ? none : "Loading…" }];
  return (
    <Dropdown
      align="end"
      entries={written ? prs : [{ label: "Write instructions", key: "w", run: onWrite }]}
      onOpenChange={(open) => open && written && void refetch()}
      trigger={
        <button type="button" className="button small run-bot">
          Review PR
          <span className="pill-chevron">
            <ChevronDown size={12} aria-hidden />
          </span>
        </button>
      }
    />
  );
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
