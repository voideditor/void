import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import type { EnvRequest, PluginStatus, QuestionRequest, RequestAnswer } from "../../shared/types";
import { ENV_NAME } from "../envVars";
import { pluginState } from "../plugins";
import { pluginProposal } from "../plugins/registry";
import { envAnswer } from "../requests";
import { tool, type ToolContext } from "./context";

/** The tool that asks the user for a reply in their own words: in a chat, it waits for one, given on its card's line. */
export const ASK_TEXT_TOOL = "ask_user_text";

/** What it says, the user having written since without seeing it: what they wrote comes next, in this turn or the next. */
export const NOT_ASKED = "Not shown: the user sent you a message while you were working, before seeing this. It comes next. Answer it, then ask again only if you still need to.";

/** What it says, skipped by the user writing in the chat instead of answering it: what they wrote is no answer to it. */
export const WROTE_INSTEAD = "The user skipped this and wrote to you in the chat instead. Their message comes next.";

/** In each tool that waits for the user's answer (the user's words, Dec 24). */
const EXPLAIN_FIRST = "Explain the situation to the user before calling this if relevant, because this tool waits for the user.";

/**
 * A question for the user as it's taken, whichever tool asks it: the whole of it, ending with a question mark (the user's call,
 * Dec 23: "all things should be questions when it uses that tool"), never a command or a label.
 */
function asked(text: string): string {
  const question = text.trim();
  if (!question.endsWith("?")) throw new Error(`Ask it as a question, ending with a question mark (not "${question.slice(0, 80)}").`);
  return question;
}

/** What the agent can ask for and show in the chat. */
export function userTools(ctx: ToolContext) {
  return {
    ...askTools(ctx),
    ...envTool(ctx),
    connect_plugin: connectPlugin(ctx),
    show_widget: tool({
      description:
        "Show the user a picture in the chat when it explains something better than words would, like a diagram, a chart, a mockup or a few options side by side. You write it as HTML or SVG, and it appears in your reply right where you call this. For a whole page, or something they'll want to come back to, use start_preview.",
      inputSchema: z.object({
        html: z
          .string()
          .min(1)
          .max(500_000)
          .describe(
            "Some HTML (without <html>, <head> or <body>) or an <svg>. It sits on the chat's own background, so use the app's colors and font and it will fit light and dark mode: --text, --muted, --faint, --bg, --sidebar, --bubble, --border, --accent and --on-accent, --busy, --added, --removed, --danger, and --ui-font. Scripts run. Libraries can only come from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com or esm.sh, and nothing else can be fetched. Links open beside the chat.",
          ),
      }),
      execute: async () => "Shown to the user.",
    }),
  };
}

/**
 * Questions put to the user in the chat's question box, whichever tool asks them, and what they answered. What they've sent
 * since, they sent without seeing them: no answer to them, they're not asked, the reply goes on to it. Written in the chat
 * instead, they're skipped.
 */
async function put(ctx: ToolContext, toolCallId: string, request: QuestionRequest) {
  if (await ctx.unread?.()) return { shown: false, note: NOT_ASKED };
  return questionsResult(request, await ctx.ask(toolCallId, request));
}

/** What a question's call returns for what the user said (put): their answers, and those they skipped; or all skipped, or written instead. */
export function questionsResult(request: QuestionRequest, answers: RequestAnswer) {
  if (typeof answers !== "object" || answers === null) return { skipped: true, note: answers === false ? WROTE_INSTEAD : SAID_NO.skipped };
  const skippedQuestions = request.questions.flatMap(({ question }) => (Object.hasOwn(answers, question) ? [] : [question]));
  return skippedQuestions.length ? { answers, skippedQuestions } : { answers };
}

/** That the chat waits on the user, a checklist, and questions with options. */
function askTools(ctx: ToolContext) {
  return {
    [ASK_TEXT_TOOL]: tool({
      description:
        `Ask the user a question they answer in their own words, and wait for the answer. Only use it when you can't go on without them, like when you need a file, a review, or something only they can do. ${EXPLAIN_FIRST} Their sidebar marks this chat until they answer. If you can offer choices, use ask_user_options. If they write in the chat instead, the question is skipped and their message comes next.`,
      inputSchema: z.object({
        question: z.string().max(500).describe('The whole question, ending with a question mark, like "Can you send me the mockup?"'),
      }),
      // Asked as any question is, with no options to pick: answered in their own words.
      execute: (input, { toolCallId }) => put(ctx, toolCallId, { kind: "questions", questions: [{ question: asked(input.question), header: "", options: [] }] }),
    }),
    todo_write: tool({
      description:
        "Keep a checklist that the user can see in the chat. Use it when the work has several steps. Each time something changes, send the whole list again. Mark a step in_progress when you start it, one at a time, and completed as soon as it's done.",
      inputSchema: z.object({
        todos: z.array(z.object({ content: z.string().describe('What to do, like "Add the settings page".'), status: z.enum(["pending", "in_progress", "completed"]).describe("How far along it is.") })).min(1).max(30).describe("The whole list, in order."),
      }),
      execute: async ({ todos }) => ({ done: todos.filter((t) => t.status === "completed").length, of: todos.length }),
    }),
    ask_user_options: tool({
      description:
        `Ask the user to choose between options, and wait for their answer. Use it for a decision that's really theirs, once you've done everything that doesn't depend on it. ${EXPLAIN_FIRST}\n\nYou can ask up to 4 questions at once, with 2 to 4 options each. They can also type their own answer or skip a question, and the ones they skip are listed in skippedQuestions. If they write in the chat instead, your questions are skipped and their message comes next. Whatever they choose, it isn't permission to run a command.`,
      inputSchema: z.object({
        questions: z
          .array(
            z.object({
              question: z.string().describe("The whole question, ending with a question mark."),
              header: z.string().max(16).describe('A label for it, in a word or two, like "Auth method".'),
              options: z.array(z.object({ label: z.string().describe("The choice, in 1 to 5 words."), description: z.string().optional().describe("What choosing it would mean, if that isn't obvious.") })).min(2).max(4).describe("What they can choose from."),
              multiSelect: z.boolean().optional().describe("Set this to let them pick more than one."),
            }),
          )
          .min(1)
          .max(4)
          .describe("Your questions."),
      }),
      execute: (input, { toolCallId }) => {
        const questions = input.questions.map((q) => ({ ...q, question: asked(q.question) }));
        if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Each question must be different.");
        return put(ctx, toolCallId, { kind: "questions", questions });
      },
    }),
  };
}

/** The card uses Plugins' own Add flow. Neither Full access nor an answer to this call can install anything. */
function connectPlugin(ctx: ToolContext) {
  return tool({
    description: "Suggest a plugin from Void's catalog when it would help with what the user asked for. They see a card with your reason, and you wait while they connect it or skip it. Void handles the setup, so don't ask for passwords or keys yourself. If they skip it, don't suggest it again.",
    inputSchema: z.strictObject({
      name: z.string().trim().min(1).max(255).describe('Its exact name in the catalog, like "Linear", or its MCP registry id, like "app.linear/linear". Not a web address or a command.'),
      reason: z.string().trim().min(1).max(500).describe("How it would help, in one sentence. The user reads this, so leave out anything secret."),
    }),
    execute: async ({ name, reason }, { toolCallId }) => {
      const proposal = await pluginProposal(name).catch(() => null);
      if (proposal === null) return { shown: false, note: "Couldn’t check the plugin registry. No plugin was proposed." };
      if (!proposal) return { shown: false, note: "No exact match. Use a curated title such as Linear, or an exact MCP registry ID. The user can search Plugins for others." };
      const { server } = proposal;
      const plugin = { name: server.name, title: server.title };
      try {
        // The same card lets them finish setup of one already added, e.g. sign in or retry a failed connection.
        const already = await pluginState(server.name);
        if (already === "connected") return { ...plugin, alreadyAdded: true, status: already, note: pluginNote(already) };
        if (ctx.signal.aborted || await ctx.unread?.()) return { shown: false, note: NOT_ASKED };
        const answer = await ctx.ask(toolCallId, { kind: "plugin", server, reason });
        const status = await pluginState(server.name);
        if (answer !== true) return { ...plugin, skipped: true, ...(status && { added: true, status }), note: "The user skipped this. Don’t use the plugin unless they ask." };
        if (!status) return { ...plugin, added: false, note: "The plugin isn’t installed." };
        return { ...plugin, added: true, status, note: pluginNote(status) };
      } finally {
        proposal.release();
      }
    },
  });
}

function pluginNote(status: PluginStatus["state"]): string {
  return status === "connected"
    ? "Call use_plugin with just name for the current tools in this turn."
    : "Not connected yet. Setup may need attention in Plugins. Call use_plugin with just name to check for tools in this turn.";
}

/** A secret the project's commands need, for a chat with a folder in a project. */
function envTool(ctx: ToolContext) {
  const { env } = ctx;
  if (!env || ctx.cwd === null) return {};
  return {
    ask_user_env_var: tool({
      description: `Ask the user for a key or another secret that this project's commands need. ${EXPLAIN_FIRST} They type it into a hidden field and choose where to save it, and your commands then have it as an environment variable. You're only told whether they saved it, never what it is. Don't ask for a secret any other way, and never print one.`,
      inputSchema: z.object({
        name: z.string().regex(ENV_NAME).describe("The variable's name, like STRIPE_SECRET_KEY."),
        reason: z.string().describe("What you need it for, in one sentence. The user reads this."),
        scope: z.enum(["local", "shared"]).optional().describe('Who you think should have it: "local" for just this user (the default, and the right one if you\'re not sure) or "shared" for a key everyone on the team should use. The user decides.'),
        replace: z.boolean().optional().describe("Set this to ask again for one that's already saved, for example because it was wrong."),
      }),
      execute: async ({ name, reason, scope, replace }, { toolCallId }) => {
        const prompt = await env.request(name, scope ?? "local", replace === true);
        if (!prompt) return { name, set: true, note: "It was already set." };
        const request: EnvRequest = { kind: "env", name, reason, ...prompt.options };
        const answer = envAnswer(request, await ctx.ask(toolCallId, request));
        if (!answer) throw new Error(SAID_NO.notGiven(name));
        try {
          await prompt.save(answer.value, answer.scope);
        } catch {
          // A storage error could include the submitted value. Only the outcome goes back to the agent.
          throw new Error(`Couldn’t save ${name}. Check the project’s key settings.`);
        }
        return { name, set: true };
      },
    }),
  };
}
