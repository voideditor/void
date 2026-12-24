import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { isActionQuestion, type EnvRequest, type PluginStatus, type QuestionRequest } from "../../shared/types";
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

const ACTIONS = "Use actions for one decision with two short, distinct, single-line labels, primary first. Put context in the question. Omit descriptions and multi-select.";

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
    ...(!ctx.review && !ctx.requestTarget.reviewer && { propose_plugin: proposePlugin(ctx) }),
    show_widget: tool({
      description:
        "Show the user a visual in the chat, when a picture says it better than words: a diagram, a chart, a mockup, options side by side. It's HTML or SVG, drawn in a sandboxed frame as tall as it is, where the call is.",
      inputSchema: z.object({
        html: z
          .string()
          .min(1)
          .max(500_000)
          .describe(
            "HTML (a fragment: no <html>, <head> or <body>) or an <svg>. Use the app's colors and font, as CSS variables, so it fits light and dark: --text, --muted, --faint, --bg, --sidebar, --bubble, --border, --accent and --on-accent, --busy, --added, --removed, --danger, and --ui-font. Its background is the chat's. Scripts run; libraries load only from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com or esm.sh, and nothing else can be fetched. Links open beside the chat",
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
  const answers = await ctx.ask(toolCallId, request);
  if (typeof answers !== "object" || answers === null) return { skipped: true, note: answers === false ? WROTE_INSTEAD : SAID_NO.skipped };
  const skippedQuestions = request.questions.flatMap(({ question }) => (Object.hasOwn(answers, question) ? [] : [question]));
  return skippedQuestions.length ? { answers, skippedQuestions } : { answers };
}

/** That the chat waits on the user, a checklist, and questions with options. */
function askTools(ctx: ToolContext) {
  return {
    [ASK_TEXT_TOOL]: tool({
      description:
        "Ask the user a question they answer in their own words, when you can't go on without them (the app marks the chat in its sidebar until they answer): for an answer, a review, a decision, or something only they can do. Say what you need in your reply first. It shows the question in the chat, waits for their answer and returns it. Not for questions with options to pick: those are ask_user_options. If they write to you in the chat instead, it's skipped, and their message comes next.",
      inputSchema: z.object({
        question: z.string().max(500).describe('The whole question, ending with a question mark, e.g. "Can you send the mockup?"'),
      }),
      // Asked as any question is, with no options to pick: answered in their own words.
      execute: (input, { toolCallId }) => put(ctx, toolCallId, { kind: "questions", questions: [{ question: asked(input.question), header: "", options: [] }] }),
    }),
    todo_write: tool({
      description:
        "Keep a checklist of a task's steps, which the user sees in the chat: use it for work with several steps. Send the whole list each time it changes, each step pending, in_progress (one at a time) or completed; mark a step completed as soon as it's done.",
      inputSchema: z.object({
        todos: z.array(z.object({ content: z.string().describe('The step, in the imperative, e.g. "Add the settings page"'), status: z.enum(["pending", "in_progress", "completed"]) })).min(1).max(30),
      }),
      execute: async ({ todos }) => ({ done: todos.filter((t) => t.status === "completed").length, of: todos.length }),
    }),
    ask_user_options: tool({
      description:
        'Ask the user 1 to 4 questions with 2 to 4 options each when the choice changes what you do. Say what they need to know in your reply first. It waits for their answers and returns them. They can type an answer or skip individual questions: if they answer only some, skippedQuestions lists the others. If they write to you in the chat instead, the questions are skipped, and their message comes next. For a simple decision, layout "actions" offers two buttons that answer immediately and a text reply, with no Skip or Submit. Answers never authorize commands.',
      inputSchema: z.object({
        layout: z.enum(["actions"]).optional().describe(ACTIONS),
        questions: z
          .array(
            z.object({
              question: z.string().describe("The whole question, ending with a question mark"),
              header: z.string().max(16).describe('A label of a word or two, e.g. "Auth method"'),
              options: z.array(z.object({ label: z.string().describe("1 to 5 words"), description: z.string().optional().describe("What choosing it means") })).min(2).max(4),
              multiSelect: z.boolean().optional().describe("Whether they can pick more than one"),
            }),
          )
          .min(1)
          .max(4),
      }).refine((input) => !input.layout || isActionQuestion(input), ACTIONS),
      execute: (input, { toolCallId }) => {
        const questions = input.questions.map((q) => ({ ...q, question: asked(q.question) }));
        if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Each question must be different.");
        return put(ctx, toolCallId, { kind: "questions", questions, ...(input.layout && { layout: input.layout }) });
      },
    }),
  };
}

/** The card uses Plugins' own Add flow. Neither Full access nor an answer to this call can install anything. */
function proposePlugin(ctx: ToolContext) {
  return tool({
    description: "Offer a plugin from Void’s catalog when it would help with the user’s task. Waits for the user to add it and connect or skip. Never ask for credentials: Void handles setup. Don’t repeat a skipped proposal.",
    inputSchema: z.strictObject({
      name: z.string().trim().min(1).max(255).describe('Exact curated title (e.g. "Linear") or MCP registry ID (e.g. "app.linear/linear"). Never a URL or command.'),
      reason: z.string().trim().min(1).max(500).describe("How this plugin helps with the task, in a sentence the user sees. No secrets."),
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
      description: "Ask for a secret your project's commands need, like an API key. The user enters it in a hidden field and chooses where to save it. It waits for them to save or skip it, and returns only its status. Commands get the environment variable. Never ask for secrets in chat or print their values.",
      inputSchema: z.object({
        name: z.string().regex(ENV_NAME).describe("e.g. STRIPE_SECRET_KEY"),
        reason: z.string().describe("What it's for, in a sentence the user sees"),
        scope: z.enum(["local", "shared"]).optional().describe("Suggest local for personal keys or when unsure (default). Suggest shared only for a project key meant for every team member. The user decides."),
        replace: z.boolean().optional().describe("Ask again though it's set, e.g. when the value they gave was wrong"),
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
