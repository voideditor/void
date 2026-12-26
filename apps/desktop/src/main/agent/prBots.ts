import { z } from "zod";
import { asTyped } from "../../shared/instructions";
import { PR_EVENTS, ruleFrom, ruleText, type PrEvent, type PrRule } from "../../shared/triggers";
import type { RepoReviewer } from "../../shared/types";
import { nameNewBot } from "../botNames";
import * as repoReviewers from "../repoReviewers";
import * as reviewRuns from "../reviewRuns";
import { stateChanged } from "../state";
import * as team from "../teamPrBots";
import { tool, type TaskLead, type ToolContext } from "./context";
import { NOT_ASKED, WROTE_INSTEAD } from "./user";

type Asked = { name?: string | undefined; instructions?: string | undefined; types?: PrEvent[] | undefined; branches?: string[] | undefined; paths?: string[] | undefined; paths_ignore?: string[] | undefined; drafts?: boolean | undefined };
type Edit = { name?: string; instructions?: string; rule?: PrRule };

/** What's asked to change: when it reviews, whole, if any of that's given. */
function editOf({ name, instructions, paths_ignore: pathsIgnore, ...when }: Asked, isNew: boolean): Edit {
  if (isNew && (!name || !instructions)) throw new Error("A new PR bot needs a name and instructions.");
  const rule = { ...when, pathsIgnore };
  const edit = { ...(name && { name }), ...(instructions && { instructions }), ...(Object.values(rule).some((v) => v !== undefined) && { rule: ruleFrom(rule) }) };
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
 * The project's PR bots, to a session's agent: it can see them and what they've said, and propose a change to one or a new one, which
 * the user saves or doesn't. It can't run them (the user's call, Dec 26: "remove the tool that lets other ai's run them; they should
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
            latest: runs.filter((r) => r.reviewerId === b.id && r.pr).slice(0, 5).map((r) => ({ pull_request: r.pr?.url, commit: r.commit.sha.slice(0, 7), verdict: r.review.state, ...("summary" in r.review && { summary: r.review.summary }), ...(r.comment && "url" in r.comment && { comment: r.comment.url }) })),
          })),
        };
      },
    }),
    propose_pr_bot_edit: tool({
      description:
        "Suggest a change to one of this project's PR bots, or a new one. The user sees what it would say on a card, and nothing changes unless they save it. The whole team shares these bots, so only do this when the user wants it.",
      inputSchema: z.strictObject({
        bot: z.string().optional().describe("The bot to change, by its name from list_pr_bots. Leave it out to suggest a new one."),
        name: z.string().trim().min(1).max(60).optional().describe('Its new name: a word or two in sentence case, like "Code quality".'),
        instructions: z.string().trim().min(1).max(20_000).optional().describe("Its full instructions, in place of the ones it has. It reads the pull request and its code but can't run anything, so ask only for what reading can tell."),
        types: z.array(z.enum(PR_EVENTS)).optional().describe("When it reviews, by GitHub Actions' names. synchronize is a new commit. Give all of these fields together to change when it reviews."),
        branches: z.array(z.string()).optional().describe("Only pull requests into these branches. Globs work."),
        paths: z.array(z.string()).optional().describe("Only pull requests that change files matching one of these globs."),
        paths_ignore: z.array(z.string()).optional().describe("Not pull requests that only change files matching these globs."),
        drafts: z.boolean().optional().describe("Drafts too."),
        reason: z.string().trim().min(1).max(500).describe("Why you're suggesting it, in one short sentence. The user reads this on the card."),
      }),
      execute: async ({ bot: which, reason, ...asked }, { toolCallId }) => {
        const bot = which === undefined ? null : await named(which);
        const edit = editOf(asked, bot === null);
        if (ctx.signal.aborted || (await ctx.unread?.())) return { shown: false, note: NOT_ASKED };
        const name = edit.name ?? bot?.name ?? "";
        const answer = await ctx.ask(toolCallId, { kind: "pr-bot", bot: bot?.name ?? null, reason, ...edit, name, ...((bot ? bot.teamId : await team.isTeams(projectId)) && { shared: true as const }) });
        if (answer !== true) return { skipped: true, note: answer === false ? WROTE_INSTEAD : "The user skipped this. Don't propose it again unless they ask." };
        if (bot) await change(bot, edit);
        else await repoReviewers.add({ projectId, instructions: "", ...edit, name });
        stateChanged();
        return { saved: name, note: "It follows this from its next review on." };
      },
    }),
  };
}

/** What a session's agent is told of its project's PR bots: they come by themselves, and what they say is on the pull request. None, nothing said. */
export const botLines = (bots: readonly string[] | null | undefined): string[] =>
  bots?.length
    ? [`This project has PR bots, which review pull requests by themselves when they're opened or pushed to, and comment there: ${bots.map((b) => JSON.stringify(b)).join(", ")}. You can't run them. When you open a pull request or push to one, they take a few minutes, so if the user wants their comments handled, read them on the pull request then.`]
    : [];
