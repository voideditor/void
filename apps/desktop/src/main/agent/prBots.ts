import { z } from "zod";
import { asTyped } from "../../shared/instructions";
import { isError } from "../../shared/reviewRuns";
import { DEFAULT_PR_EVENTS, PR_EVENTS, ruleFrom, ruleText, type PrEvent, type PrRule } from "../../shared/triggers";
import type { RepoReviewer } from "../../shared/types";
import { nameNewBot } from "../botNames";
import * as repoReviewers from "../repoReviewers";
import * as reviewRuns from "../reviewRuns";
import { stateChanged } from "../state";
import * as team from "../teamPrBots";
import { tool, type TaskLead, type ToolContext } from "./context";
import { declined } from "./reach";

type Asked = { name?: string | undefined; instructions?: string | undefined; types?: PrEvent[] | undefined; branches?: string[] | undefined; paths?: string[] | undefined; paths_ignore?: string[] | undefined; drafts?: boolean | undefined };
type Edit = { name?: string; instructions?: string; rule?: PrRule };

const NAME = z.string().trim().min(1).max(60).describe('Its name: a word or two in sentence case, like "Code quality".');
const INSTRUCTIONS = z.string().trim().min(1).max(20_000).describe("Its full instructions, in place of any it has. It reads the pull request and its code but can't run anything, so ask only for what reading can tell.");
const WHY = z.string().trim().min(1).max(500).describe("Why, in one short sentence. The user reads this on the card.");
/** Which pull requests it reviews. */
const RULE = {
  types: z.array(z.enum(PR_EVENTS)).optional().describe("When it reviews, by GitHub Actions' names. synchronize is a new commit. If you leave this out, a new bot reviews on opened, synchronize and ready_for_review, and a bot whose other review settings you change reviews on all four. Give all of these fields together to change when it reviews."),
  branches: z.array(z.string()).optional().describe("Only pull requests into these branches. Globs work."),
  paths: z.array(z.string()).optional().describe("Only pull requests that change files matching one of these globs."),
  paths_ignore: z.array(z.string()).optional().describe("Not pull requests that only change files matching these globs."),
  drafts: z.boolean().optional().describe("Include drafts."),
};

/** What's asked to change: when it reviews, whole, if any of that's given; no events listed, `none` (ruleFrom: a new bot's, the defaults). */
function editOf({ name, instructions, paths_ignore: pathsIgnore, ...when }: Asked, none: readonly PrEvent[] = PR_EVENTS): Edit {
  const rule = { ...when, pathsIgnore };
  const edit = { ...(name && { name }), ...(instructions && { instructions }), ...(Object.values(rule).some((v) => v !== undefined) && { rule: ruleFrom(rule, none) }) };
  if (Object.keys(edit).length === 0) throw new Error("Say what to change.");
  return edit;
}

async function change(bot: RepoReviewer, { name, instructions, rule }: Edit): Promise<void> {
  if (instructions) await repoReviewers.setInstructions(bot.id, instructions);
  if (rule) await repoReviewers.setRule(bot.id, rule);
  if (name) await repoReviewers.rename(bot.id, name);
  // One still called New PR bot, built with the user in a session: named by what it now checks.
  else if (instructions) void nameNewBot(bot.id);
}

/**
 * The project's PR bots, to a session's agent: it can see them and what they've said, and change one or make a new one, only as the user
 * says so on a card, always (a team shares them). It can't run them (the user's call, Dec 26: "remove the tool that lets other ai's run them; they should
 * really be pr-triggered. they should be able to view them, and propose editing them, but not run them").
 */
export function prBotTools(ctx: ToolContext, { projectId }: Pick<TaskLead, "projectId">) {
  const named = async (name: string) => {
    const all = await repoReviewers.ofProject(projectId);
    const bot = all.find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
    if (!bot) throw new Error(`This project has no PR bot named ${name}. Its PR bots: ${all.map((b) => b.name).join(", ") || "none"}.`);
    return bot;
  };
  return {
    list_pr_bots: tool({
      description:
        "See this project's PR bots: what each one checks, which pull requests it reviews, and what it said about the latest ones. They review pull requests by themselves and comment there. You can't run them.",
      inputSchema: z.strictObject({}),
      execute: async () => {
        const [all, here, theirs] = await Promise.all([repoReviewers.ofProject(projectId), reviewRuns.list(), team.runs()]);
        const runs = [...here, ...theirs].sort((a, b) => b.at - a.at);
        return {
          bots: all.map((b) => ({
            name: b.name, checks: asTyped(b.instructions).slice(0, 4000), reviews: ruleText(b.rule), rule: b.rule,
            latest: runs.filter((r) => r.reviewerId === b.id && r.pr).slice(0, 5).map((r) => ({ pull_request: r.pr?.url, commit: r.commit.sha.slice(0, 7), verdict: isError(r.review) ? "error" : r.review.state, ...("summary" in r.review && { summary: r.review.summary }), ...("why" in r.review && { why: r.review.why }), ...(r.comment && "url" in r.comment && { comment: r.comment.url }) })),
          })),
        };
      },
    }),
    create_pr_bot: tool({
      description:
        "Make a new PR bot for this project, which reviews its pull requests by itself and comments on them. The user sees what it would say on a card, and nothing is made unless they add it. In a team, everyone shares these bots, so only do this when the user wants one.",
      inputSchema: z.strictObject({ name: NAME, instructions: INSTRUCTIONS, ...RULE, reason: WHY }),
      execute: async ({ reason, ...asked }, { toolCallId }) => {
        const edit = editOf(asked, DEFAULT_PR_EVENTS);
        const { name, instructions } = asked;
        const shared = await team.isTeams(projectId);
        const no = await declined(ctx, toolCallId, reason, (why) => ({ kind: "pr-bot", bot: null, ...edit, name, reason: why, ...(shared && { shared: true as const }) }));
        if (no) return no;
        await repoReviewers.add({ projectId, ...edit, instructions, name });
        stateChanged();
        return { added: name, note: "It reviews pull requests from now on." };
      },
    }),
    edit_pr_bot: tool({
      description:
        "Change one of this project's PR bots: its name, what it checks, or which pull requests it reviews. The user sees what it would say on a card, and nothing changes unless they save it. In a team, everyone shares these bots, so only do this when the user wants it.",
      inputSchema: z.strictObject({ bot: z.string().describe("The bot to change, by its name from list_pr_bots."), name: NAME.optional(), instructions: INSTRUCTIONS.optional(), ...RULE, reason: WHY }),
      execute: async ({ bot: which, reason, ...asked }, { toolCallId }) => {
        const bot = await named(which);
        const edit = editOf(asked);
        const no = await declined(ctx, toolCallId, reason, (why) => ({ kind: "pr-bot", bot: bot.name, ...edit, name: edit.name ?? bot.name, reason: why, ...(bot.teamId && { shared: true as const }) }));
        if (no) return no;
        await change(bot, edit);
        stateChanged();
        return { saved: edit.name ?? bot.name, note: "It follows this from its next review on." };
      },
    }),
  };
}

/** What a session's agent is told of its project's PR bots: they come by themselves, and what they say is on the pull request. None, nothing said. */
export const botLines = (bots: readonly string[] | null | undefined): string[] =>
  bots?.length
    ? [`This project has PR bots, which review pull requests by themselves when they're opened or pushed to: ${bots.map((b) => JSON.stringify(b)).join(", ")}. You can't run them. Each shows as a check on the pull request, with what it found in a comment.\n\nAfter you open a pull request or push to one, use watch_checks, which waits for them along with CI. Read what they found before you merge it or say it's ready. Each passes it, fails it, or passes it with a warning. Fix what's really wrong, and tell the user what you left and why. A warning isn't a failure and doesn't block the merge: tell the user what it says instead of changing code for it. After one round of fixes, tell the user what's left instead of going again.`]
    : [];
