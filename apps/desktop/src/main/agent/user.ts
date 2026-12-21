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

const itemId = z.number().int().positive().describe("The number of the spec item it's about: it shows under that item");
const ACTIONS = "Use actions for one decision with two short, distinct, single-line labels, primary first. Put context in the question. Omit descriptions and multi-select.";

/** What's said about an item shows under it and nowhere else: an error naming the items there are, unless it's one. */
async function known(ctx: ToolContext, input: object): Promise<void> {
  if (!ctx.spec || !("id" in input) || typeof input.id !== "number") return;
  const ids = (await ctx.specItems()).flatMap((item) => (item.id === null ? [] : [item.id]));
  if (!ids.includes(input.id)) throw new Error(`There's no item ${input.id}. The spec's items are ${ids.join(", ") || "none yet"}.`);
}

/** Asking the user things: questions with options, secrets, and that the chat waits on them; in a spec, under its items. */
export function userTools(ctx: ToolContext) {
  const { spec } = ctx;
  const shown = async (input: object) => {
    await known(ctx, input);
    return "Shown to the user.";
  };
  return {
    ...askTools(ctx),
    ...envTool(ctx),
    show_widget: tool({
      description: spec
        ? "Show the user a visual under an item of their spec, when a picture says it better than words: a diagram, a chart, a mockup, options side by side. It's HTML or SVG, drawn in a sandboxed frame as tall as it is, under the item, as tell_user's notes are."
        : "Show the user a visual in the chat, when a picture says it better than words: a diagram, a chart, a mockup, options side by side. It's HTML or SVG, drawn in a sandboxed frame as tall as it is, where the call is.",
      inputSchema: z.object({
        ...(spec && { id: itemId }),
        html: z
          .string()
          .min(1)
          .max(500_000)
          .describe(
            "HTML (a fragment: no <html>, <head> or <body>) or an <svg>. Use the app's colors and font, as CSS variables, so it fits light and dark: --text, --muted, --faint, --bg, --sidebar, --bubble, --border, --accent and --on-accent, --busy, --added, --removed, --danger, and --ui-font. Its background is the chat's. Scripts run; libraries load only from cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com or esm.sh, and nothing else can be fetched. Links open beside the chat",
          ),
      }),
      execute: shown,
    }),
    ...(spec && specTools(ctx, shown)),
  };
}

/** That the chat waits on the user, a checklist, and questions with options. */
function askTools(ctx: ToolContext) {
  const { spec } = ctx;
  return {
    [ASK_TEXT_TOOL]: tool({
      description: spec
        ? "Ask the user for what you need to go on with an item, to reply to in their own words (the app marks the chat in its sidebar until they do): an answer, a review, a decision, or something only they can do. What you need goes in message, in full: it's what they see, under the item, as they don't read your replies' text; their reply comes as [text <id>]. Not for questions with options to pick: those are ask_user_options. Go on with the other items meanwhile."
        : "Ask the user for a reply in their own words when you can't go on without them (the app marks the chat in its sidebar until they reply): an answer, a review, a decision, or something only they can do. Say what you need in your reply first. It waits for their reply, on a line of its own, and returns it. Not for questions with options to pick: those are ask_user_options. If they write to you in the chat instead, it's skipped, and their message comes next.",
      inputSchema: z.object({
        ...(spec && {
          id: itemId,
          message: z.string().min(1).describe("What you need from them, in full, as Markdown: what to answer (questions with options to pick are ask_user's), or what to look at or do and where. It shows under the item; nothing else of your reply does"),
        }),
        awaiting: z.string().describe('What you\'re waiting for, in 4 words or fewer, e.g. "Review the plan"'),
      }),
      execute: async (input, { toolCallId }) => {
        await known(ctx, input);
        const awaiting = input.awaiting.trim();
        if (!awaiting || awaiting.split(/\s+/).length > 4) throw new Error("Say what you're waiting for in 1 to 4 words.");
        // A spec's shows under its item; the reply goes on with the others, and its answer is a message of its own.
        if (spec) {
          ctx.notify(awaiting);
          return { shown: true };
        }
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
        'Ask 1 to 4 questions with 2 to 4 options each when the choice changes what you do. The user can type an answer or skip individual questions. For a simple decision, layout "actions" offers two buttons that answer immediately and a text reply, with no Skip or Submit. Answers never authorize commands. ' +
        (spec
          ? "Ask under a spec item. Answers come as a [text <id>] message. Go on with other items meanwhile."
          : "Waits for answers. If the user answers only some questions, skippedQuestions lists the others."),
      inputSchema: z.object({
        ...(spec && { id: itemId }),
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
      execute: async (input, { toolCallId }) => {
        await known(ctx, input);
        const { questions, layout } = input;
        if (new Set(questions.map((q) => q.question)).size < questions.length) throw new Error("Each question must be different.");
        // A spec's show under their item; the answers are a message of their own.
        if (spec) {
          ctx.notify(questions.length === 1 ? "Answer a question" : `Answer ${questions.length} questions`);
          return { asked: true, note: "Their answers will come as a [text <id>] message." };
        }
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
  const { env, spec } = ctx;
  if (!env || ctx.cwd === null) return {};
  return {
    ask_user_env_var: tool({
      description: `Ask for a secret your project's commands need, like an API key. The user enters it in a hidden field${spec ? " under the spec item" : ""} and chooses where to save it. Commands get the environment variable. This tool returns only its status. Never ask for secrets in chat or print their values.`,
      inputSchema: z.object({
        ...(spec && { id: itemId }),
        name: z.string().regex(ENV_NAME).describe("e.g. STRIPE_SECRET_KEY"),
        reason: z.string().describe("What it's for, in a sentence the user sees"),
        scope: z.enum(["local", "shared"]).optional().describe("Suggest local for personal keys or when unsure (default). Suggest shared only for a project key meant for every team member. The user decides."),
        replace: z.boolean().optional().describe("Ask again though it's set, e.g. when the value they gave was wrong"),
      }),
      execute: async (input, { toolCallId }) => {
        await known(ctx, input);
        const { name, reason, replace } = input;
        const prompt = await env.request(name, input.scope ?? "local", replace === true);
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

/** Spec mode's: what the agent shows the user under each item, which is all they read of its reply. */
function specTools(ctx: ToolContext, shown: (input: object) => Promise<string>) {
  return {
    tell_user: tool({
      description:
        "Show the user what they should see about an item of their spec: the answer to what they asked, a decision they'd want to know of, a problem you hit, or something only they can do. They work from a spec and don't read your replies' text; this shows under the item, as your reply to it. Never a question: ask with ask_user_options or ask_user_text. Briefly, and never a summary of routine work.",
      inputSchema: z.object({ id: itemId, text: z.string().describe("Markdown, shown to the user under the item") }),
      execute: shown,
    }),
    list_items: tool({
      description:
        'List the items of the user\'s spec as they see them: each one\'s number, its words, and where it stands: queued (not started, or opened again by more from them), in_progress (you said you\'re on it), done (as you said, or as they marked it), or revoked (they dropped it); and waiting, when what you asked them about it waits for their answer. With states, only those in them, as ["queued", "in_progress"] for what\'s left to do.',
      inputSchema: z.object({ states: z.array(z.enum(["queued", "in_progress", "done", "revoked"])).optional().describe("Only items in these states; all of them if none") }),
      execute: async ({ states }) => {
        const only = states && new Set<string>(states);
        const items = (await ctx.specItems()).filter((item) => item.id !== null && (!only || only.has(item.state)));
        return items.map((item) => ({ id: item.id, state: item.state, ...(item.awaiting.length > 0 && { waiting: true }), text: item.text }));
      },
    }),
    item_status: tool({
      description:
        "Show the user what you're doing with an item of their spec: in_progress when you start on it, hand it off, or go back to it (after [text <id>], say), done as soon as it's finished (each time, not once all are), and done too when it no longer needs doing (what came after it replaced or undid it, say) or wanted only a word from you (a question you've answered with tell_user, a greeting). It shows as done only once you say so, whatever you tell_user or show_widget about it, and more from them about it ([text <id>]) opens it again.",
      inputSchema: z.object({ id: z.number().int().positive().describe("The item's number"), status: z.enum(["in_progress", "done"]) }),
      execute: shown,
    }),
  };
}
