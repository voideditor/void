import { useQuery } from "@tanstack/react-query";
import { reviewerBranch } from "../shared/reviewRuns";
import type { Effort, RepoReviewer } from "../shared/types";
import { api } from "./api";
import { ModelPicker } from "./ModelPicker";
import { setReviewerMergeInto, setReviewerSettings, useAiSettings, useAppState } from "./queries";
import { PillMenu, type MenuEntry } from "./RightClickMenu";
import { BotIcon } from "./ui/BotIcon";

/**
 * When the user would have it run, first at the foot of its Instructions tab, its robot before it (the user's call, Dec 21:
 * "bots should just have an option of being run when something is about to be merged into a branch ... the picker of when it
 * will run should simply ask which branch"): Runs before merging into <branch>, its project's branches to pick from (Merge
 * into's, its default first), its project's Merge into till one's picked. Nothing runs a bot by itself: the Main agent's told
 * of it in its system prompt, and runs it then (run_reviewers).
 */
export function BotTiming({ bot }: { bot: RepoReviewer }) {
  const project = useAppState()?.projects.find((p) => p.id === bot.projectId);
  const { data, refetch } = useQuery({ queryKey: ["into-branches", bot.projectId, project?.path], queryFn: () => api.intoBranches(bot.projectId), staleTime: 0 });
  const picked = reviewerBranch(bot, project);
  const branches = data?.branches ?? (picked ? [picked] : []);
  // Its own pick kept even while its branch is gone (Merge into's is too), so the list always shows what's checked.
  const listed = picked && !branches.includes(picked) ? [picked, ...branches] : branches;
  const fallback = project?.defaultBranch ?? null;
  const entries: MenuEntry[] = listed.length
    ? listed.map((b) => ({ label: b, id: b, checked: b === picked, ...(b === fallback && { detail: "Merge into" }), run: () => setReviewerMergeInto(bot.id, b === fallback ? null : b) }))
    : [{ empty: "No branches" }];
  const text = picked ? `Runs before merging into ${picked}` : "Runs before merging";
  return <PillMenu label="When it runs" icon={<BotIcon color={undefined} size={14} />} text={text} entries={entries} onOpenChange={(open) => open && void refetch()} />;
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
