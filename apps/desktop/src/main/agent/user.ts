import { z } from "zod";
import { SAID_NO } from "../../shared/saidNo";
import { isActionQuestion, type EnvRequest } from "../../shared/types";
import { ENV_NAME } from "../envVars";
import { envAnswer } from "../requests";
import { tool, type ToolContext } from "./context";

/** The tool that asks the user for a reply in their own words: in a chat, it waits for one, given on its card's line. */
export const ASK_TEXT_TOOL = "ask_user_text";

/** What it says, the user having written since without seeing it: what they wrote comes next, in this turn or the next. */
const NOT_ASKED = "Not shown: the user sent you a message while you were working, before seeing this. It comes next. Answer it, then ask again only if you still need to.";

/** What it says, skipped by the user writing in the chat instead of on its line: what they wrote is no answer to it. */
const WROTE_INSTEAD = "The user skipped this and wrote to you in the chat instead. Their message comes next.";

const ACTIONS = "Use actions for one decision with two short, distinct, single-line labels, primary first. Put context in the question. Omit descriptions and multi-select.";

/** What the agent can ask for and show in the chat. */
export function userTools(ctx: ToolContext) {
  return {
    ...askTools(ctx),
    ...envTool(ctx),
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

/** That the chat waits on the user, a checklist, and questions with options. */
function askTools(ctx: ToolContext) {
  return {
    [ASK_TEXT_TOOL]: tool({
      description:
        "Ask the user for a reply in their own words when you can't go on without them (the app marks the chat in its sidebar until they reply): an answer, a review, a decision, or something only they can do. Say what you need in your reply first. It waits for their reply, on a line of its own, and returns it. Not for questions with options to pick: those are ask_user_options. If they write to you in the chat instead, it's skipped, and their message comes next.",
      inputSchema: z.object({
        awaiting: z.string().describe('What you\'re waiting for, in 4 words or fewer, e.g. "Review the plan"'),
      }),
      execute: async (input, { toolCallId }) => {
        const awaiting = input.awaiting.trim();
        if (!awaiting || awaiting.split(/\s+/).length > 4) throw new Error("Say what you're waiting for in 1 to 4 words.");
        // What they've sent since, they sent without seeing this: it's no answer to it. Not asked; the reply goes on to it.
        if (await ctx.unread?.()) return { shown: false, note: NOT_ASKED };
        // A chat's waits for their reply on its card's line. Written in the chat instead (a steer), it's skipped, as questions are.
        const answer = await ctx.ask(toolCallId, { kind: "text", what: awaiting });
        if (typeof answer === "string") return { answer };
        return ctx.signal.aborted ? { skipped: true } : { skipped: true, note: WROTE_INSTEAD };
      },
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
        'Ask 1 to 4 questions with 2 to 4 options each when the choice changes what you do. The user can type an answer or skip individual questions. For a simple decision, layout "actions" offers two buttons that answer immediately and a text reply, with no Skip or Submit. Answers never authorize commands. Waits for answers. If the user answers only some questions, skippedQuestions lists the others.',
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
      execute: async ({ questions, layout }, { toolCallId }) => {
        if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Each question must be different.");
        const answers = await ctx.ask(toolCallId, { kind: "questions", questions, ...(layout && { layout }) });
        if (typeof answers !== "object" || answers === null) return { skipped: true, note: SAID_NO.skipped };
        const skippedQuestions = questions.flatMap(({ question }) => Object.hasOwn(answers, question) ? [] : [question]);
        return skippedQuestions.length ? { answers, skippedQuestions } : { answers };
      },
    }),
  };
}

/** A secret the project's commands need, for a chat with a folder in a project. */
function envTool(ctx: ToolContext) {
  const { env } = ctx;
  if (!env || ctx.cwd === null) return {};
  return {
    ask_user_env_var: tool({
      description: "Ask for a secret your project's commands need, like an API key. The user enters it in a hidden field and chooses where to save it. Commands get the environment variable. This tool returns only its status. Never ask for secrets in chat or print their values.",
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
