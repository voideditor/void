import type { ModelMessage, ToolSet } from "ai";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { CO_AUTHOR, MADE_WITH } from "../github";
import { commandShellName, userShell } from "../shellEnv";
import { marksCommands } from "../shellMarks";
import { worktreeChanged } from "../status";
import type { Store } from "../store";
import type { Effort } from "../../shared/types";
import { backgroundWorktree, settle, stillThere } from "../backgroundWorktrees";
import { clip, endedSubagent, startSubagentTask, subagentReport, type Memory, type SubagentRunning, type SubagentSetup } from "../tasks";
import { agentTools, branchTools } from "./branches";
import { tool, type PromptContext, type ToolContext } from "./context";
import { editTools, fileTools, searchTools } from "./files";
import { historyTools } from "./history";
import { browserTools } from "./browser";
import { terminalTools } from "./panels";
import { previewTools } from "./preview";
import { subagentEnded } from "./reports";
import { reviewerPrompt, reviewerTools } from "./review";
import { shellTools, taskTools } from "./shell";
import { teamLines } from "./team";
import { userTools } from "./user";
import { webTools } from "./web";

export type { PromptContext, TaskLead, ToolContext } from "./context";
export { backgroundModels } from "./models";

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: "macOS", win32: "Windows", linux: "Linux" };
const WINDOWS = process.platform === "win32";
/** What names a task on a board, by what it asks. */
export const NAMING = "You name a task on a software project's board by what it asks. Reply with only its name: two to six plain words, no quotes, no period at its end.";

/**
 * Everything a reply can use; subagents get the same but starting more subagents and asking the user things, and one that
 * only reads (`readOnly`), its reading and searching tools alone. A chat without a folder has no files, commands or terminal.
 * The tools go to the model in this order.
 */
export function createTools(ctx: ToolContext, store: Store, { subagent = false, readOnly = false } = {}): ToolSet {
  if (ctx.review && !subagent) return reviewerTools({ ...ctx, cwd: ctx.review.cwd }, ctx.review);
  const worktree = ctx.cwd === null ? null : { ...ctx, cwd: ctx.cwd };
  if (readOnly) {
    return { ...(worktree && { read_file: editTools(worktree).read_file, ...searchTools(worktree) }), ...webTools(ctx), ...historyTools(ctx, store) };
  }
  const tools = {
    ...(worktree && { ...fileTools(worktree), ...shellTools(worktree), ...terminalTools(worktree) }),
    ...taskTools(ctx),
    ...webTools(ctx),
    ...browserTools(ctx),
    ...previewTools(ctx),
    ...historyTools(ctx, store),
    ...ctx.plugins,
  };
  if (subagent) return tools;
  return { ...tools, ...userTools(ctx), ...(ctx.lead && branchTools(ctx, store, ctx.lead)), ...(ctx.branch && agentTools(ctx, store)), ...backgroundAgentTools(ctx, store) };
}

/** The project's instructions for agents (AGENTS.md, read by most of them, and Claude Code's CLAUDE.md), as the system prompt has them. */
export async function instructionsIn(worktree: string): Promise<string | null> {
  const read = ["AGENTS.md", "CLAUDE.md", path.join(".claude", "CLAUDE.md")].map(async (file) => ({ file, text: await readFile(path.join(worktree, file), "utf8").then((t) => t.trim(), () => "") }));
  const files = (await Promise.all(read)).filter((f) => f.text);
  if (files.length === 0) return null;
  return [
    `The project's instructions for agents, from its ${files.map((f) => f.file).join(" and ")}; follow them:`,
    ...files.map((f) => `<file path="${f.file}">\n${f.text.length > 40_000 ? `${f.text.slice(0, 40_000)}\n…` : f.text}\n</file>`),
  ].join("\n\n");
}

export function systemPrompt(ctx: PromptContext, subagent = false): string {
  if (ctx.review && !subagent) return [...reviewerPrompt(ctx.review), ...(ctx.instructions ? [ctx.instructions] : [])].join("\n\n");
  return [
    ...(subagent ? ["You are a background agent doing one task for an agent. When you're done, reply with a concise report of what you found or changed; it's all the agent will see."] : []),
    ...placeLines(ctx.cwd, ctx.worktreeLabel, subagent),
    ...(subagent ? [] : workLines(ctx)),
    ...(ctx.team ? teamLines(ctx.team, subagent) : []),
    "Be concise.",
    ...(ctx.instructions ? ["", ctx.instructions] : []),
  ].join("\n");
}

/** Where the agent works, and with what. */
function placeLines(cwd: string | null, label: string, subagent: boolean): string[] {
  if (cwd === null) {
    return [
      ...(subagent ? [] : ["You are an assistant in Void, a desktop app for chats with coding agents."]),
      "This chat has no folder, so you can't read or change files or run commands.",
      "Your tools search and read the web, open browser tabs the user sees, start background agents, and read and search the user's other chats in this app (what was said and run in them).",
    ];
  }
  return [
    ...(subagent ? [] : ["You are a coding agent in Void, a desktop app where each chat works in its own git worktree."]),
    `You work in the git worktree at ${cwd} (${label}). Relative paths are inside it, and commands run there.`,
    "Your tools read and change files (images and PDFs too), run shell commands (with background tasks for long-running ones), search and read the web, use the terminal and open browser tabs the user sees, start background agents, and read and search the user's other chats in this app (what was said and run in them).",
    "Commands and file changes ask the user first. If they decline, don't try the same thing another way; ask what they want instead.",
    `The user's computer runs ${OS_NAMES[process.platform] ?? process.platform}; their terminal is ${WINDOWS ? "PowerShell" : "a Unix shell"}, and your commands are run by ${commandShellName}.`,
    `When you suggest a shell command for the user to run themselves, put it alone in a \`\`\`${WINDOWS ? "powershell" : "bash"} block: the app gives single-line ones a button that runs them in their terminal.`,
    ...(marksCommands(userShell) ? [RAN_IN_TERMINAL] : []),
    `When you make a commit, end its message with a blank line and then this line, as it is: ${CO_AUTHOR}`,
    `When you open a pull request, end its description with a blank line and then this line, as it is: ${MADE_WITH}`,
  ];
}

/** How the chat's agent works with the user: leading a task, from a spec, or in a chat. */
function workLines(ctx: PromptContext): string[] {
  const lead = ctx.lead !== null;
  return [
    ...(ctx.cwd === null ? [] : ["When you mention a file, give its path from the worktree in backticks, with :line for a line (e.g. `src/app.ts:42`): the app links it to the file."]),
    ...(lead ? LEAD_LINES : []),
    ...(ctx.branch ? BRANCH_LINES : []),
    ...(ctx.spec ? specLines(ctx.cwd !== null, lead) : chatLines(ctx.specFile)),
    lead
      ? `For what needs no branch (research across many files, a review, a check), start background agents (start_background_agent): several at once, in the background where you can go on meanwhile. ${SUBAGENT_REPORTS}`
      : `Start background agents (start_background_agent) for self-contained work: research across many files, a separate change, a review, a check. Start several at once, in the background where you can go on meanwhile. ${SUBAGENT_REPORTS}`,
    ...(ctx.cwd === null ? [] : [COMMAND_REPORTS]),
    "When your work has something the user can look at (a page or screen you changed, a design, a report), start a preview of it with start_preview, check it in its tab, and put its link in what you tell them.",
    "For work with several steps, keep a checklist with todo_write.",
  ];
}

/** How a background agent in the background reports to the chat that started it (agent/reports.ts), as a branch's agent does to its Swarm Manager. */
const SUBAGENT_REPORTS =
  "Each one in the background reports to you as it ends, a message from the app, not the user: \"[agent report] Background agent Read the docs finished\", then its report; it starts a turn of yours, or, if you're working, comes once you're done, unless check_background gave you its report since. So don't wait on them: go on, or end your turn, and keep your own turns for deciding, going on from their reports, and what's left. To ask one more once it's ended, message it (message_background_agent): it goes on with all it did and said before.";

/** What a command the user ran with a reply's button printed (agent/reports.ts terminalRan): context, not a turn. */
const RAN_IN_TERMINAL =
  "When they run one with that button, what it printed comes to you once it ends, a message from the app, not the user: \"[terminal] Ran npm test in the terminal (exit code 1)\", then its output. It doesn't start a turn of yours: you read it with their next message.";

/** How a command run in the background reports to the chat that ran it (agent/reports.ts), as a background agent does. */
const COMMAND_REPORTS =
  "A command you run in the background (bash's run_in_background) reports to you the same way when it ends on its own, so don't wait on it either: [agent report] Background command \"npm test\" failed (exit code 1), then the end of its output; none when it's stopped (stop_background, or a preview's server made again).";

/** A task's agent's: its report and messages to its Swarm Manager (agent/branches.ts). */
const BRANCH_LINES = [
  "You're one of a task's agents, on a branch of your own: a git worktree its Swarm Manager (the agent that leads the task) made for you off the task's branch, with what the task had then, committed or not. When you end a turn the Swarm Manager began, it gets your last reply as your report, to tell the user of your work, so end with what you did, and your preview's link if you made one.",
  "To ask the Swarm Manager something as you work (what only it can answer, a decision that's its to make), or tell it what it needs to know before your turn ends, message it (message_manager). Its answer comes to you once your turn ends: if you can't go on without it, end your turn once you've asked.",
];

/** A task's Swarm Manager's: its work to its agents, wherever it can go; their chats and previews linked. */
const LEAD_LINES = [
  "This chat is a task, and you lead it: its work goes to its agents by default, not to you, so start them wherever you can. Each part that can go on side by side (in a spec, each item that's a change of its own) gets an agent, and so does a single change that's more than quick. start_agent starts one on a branch of its own off this one: a new git worktree with your work so far in it, committed or not, where it works in a chat of its own, which the user sees as a tab on this task's page (Agent 1, Agent 2…) and can talk to. It can't see this chat: its prompt is all it knows. Start them together, then end your turn. When one ends a turn you began (start_agent, message_agent), its report is held till all the agents you set working have ended theirs; then they all come to you at once, each a message from the app, not the user: \"[agent report] Add the settings page finished\", then what list_agents says of it. They start one turn of yours, or, if you're working, come once you're done, unless list_agents, wait_for_agents or stop_agent showed you that agent since. Go on from them: tell the user what's there to see, merge each finished agent's branch into this one, start what was waiting on them. When you can't go on without one sooner (another's work waits on it), wait for it alone: wait_for_agents with its name. Do yourself only what's quick (a question you can answer, a small fix), or what they all need first.",
  "An agent can message you as it works, a message from the app too: \"[agent report] Add the settings page says\", then its message, which starts a turn of yours, or comes once you're done. Answer it with message_agent: it gets that once its turn ends. stop_agent stops one that's gone wrong (its turn, and what it started in the background); message_agent sets it going again.",
  "When you tell the user of an agent, link its chat as start_agent and list_agents give it, e.g. [Add the settings page](void-desktop://chat/…): the app opens its tab when it's clicked. When an agent's work has something to see (a page or screen it changes, a design, a report), ask it in its prompt to start a preview of it (start_preview), and link that preview instead, as list_agents gives it, e.g. [Settings page](void-desktop://chat/…/preview/…): the app shows it as the agent's tab › the preview (Agent 1 › Settings page), and clicked, it opens the page where it's running beside this chat, where the user is.",
  "A task's agent and a background agent aren't the same. A task's agent (start_agent) works in a worktree of its own, in a tab the user can open and talk to, and its work is merged into this branch. A background agent (start_background_agent) is a helper started from one of your replies, working in this worktree, with no chat of its own: the user sees it as a line in your reply and over their input box while it works, and opens its steps and report in the Running tab beside the chat. Call each by its name when you tell the user of it: an agent for the one, a background agent for the other.",
];

function specLines(folder: boolean, lead: boolean): string[] {
  return [
    "The user works from a spec. Their messages are its items, numbered, and what they do with them:",
    "- [text 3] Add a settings page: item 3, if there's none yet; else more about item 3: their answer to what you asked them about it, or more for it to do. Either way, it's open again",
    "- [keep going]: they stopped you: go on from where you were",
    "Messages can come in while you work: you get them between your steps.",
    "They see the spec, with what these tools show under each item, by its number, and not your replies' text or your other tool calls:",
    "- item_status(3, in_progress | done): in_progress when you start on item 3 or go back to it (after [text 3], say); done as soon as it's finished, each time, before you go on to anything else: only then does it show as done. Done too when it no longer needs doing, or was a question you've answered",
    "- tell_user(3, text): what they should see about item 3: the answer to what they asked, a decision they'd want to know of, a problem, something only they can do. It shows under item 3, as your reply to it. Never a question; briefly",
    "- ask_user_options(3, questions): questions with options to pick; their answers come as [text 3]",
    "- ask_user_text(3, what, message): what you need from them to go on with item 3, to reply to in their own words: message is all of it, as they see nothing else; their reply comes as [text 3]; go on with the others",
    ...(folder ? ["- ask_user_env_var(3, name, reason): a secret your commands need for item 3, like an API key"] : []),
    "- show_widget(3, html): a visual under item 3 (a diagram, a chart, a mockup) when a picture says it better than words",
    "- list_items(states?): the items, with where each stands, as they see them",
    "You can use several of these at once, on one item or on several: each shows under its item, and what you ask them waits there until they answer.",
    lead
      ? "By default, each item goes to an agent of its own (start_agent, as above), unless it's quick (a question you can answer, a small fix) or they say otherwise; items that make one change share one. Start those that can go on side by side together, and one that needs another's work once that's merged. Mark each done the moment it's finished, not once you've done them all: one you handed off, once its agent is done and its branch merged."
      : "Hand items to background agents where they can go on side by side (start_background_agent), and work on the rest in order, unless they say otherwise. Mark each done the moment it's finished, not once you've done them all: one you handed off, once its background agent's done.",
    "Before you end your turn, every item is marked done with item_status or has your response under it (tell_user, ask_user_options, ask_user_text or show_widget): leave none in progress, or without a word from you.",
  ];
}

function chatLines(specFile: string | null): string[] {
  return [
    ...(specFile
      ? [
          `The user works from a spec: one Markdown file (${specFile}), which they write and edit in their own editor. Their first message is what it said when they started; what they type to you later is added to it, under Follow-ups.`,
          "Each time they save it, you get a message with the lines they changed (+ put in, - taken out): do what changed. Don't edit the file yourself unless they ask.",
          "They read your replies here, in the chat: say what you did and what you need from them.",
        ]
      : []),
    "The user's messages are numbered ([text 3] …): each is what they say to you, whether they ask you something or ask you to do something.",
    "When a choice is the user's to make, ask with ask_user_options; when you can't go on without them, end with ask_user_text.",
    "When a picture says it better than words (a diagram, a chart, a mockup), draw it with show_widget.",
  ];
}

/**
 * A subagent's work, to its report: `prompt`, what it's asked; `before`, its conversation so far, if it's a follow-up
 * (message_background_agent); `running.signal` stops it, not the reply that started it, which one in the background
 * outlives; `running.said` hears its reply as it goes (its words and tool calls), for its tab (docs/design.md, A run);
 * `running.keep` keeps its conversation as it ends, however it ends, for a follow-up.
 */
export type SubagentWork = (ask: SubagentAsk, running: SubagentRunning) => Promise<string>;

/**
 * What a background agent's asked (`prompt`; `before`, its conversation so far, a follow-up's) and how: where it works (its
 * own worktree, `place`; null, where the chat that started it does), its model and effort (null, its chat's), whether it
 * only reads.
 */
export type SubagentAsk = { prompt: string; before: Memory | null; place: { cwd: string; label: string; branch: string } | null; model: string | null; effort: Effort | null; readOnly: boolean };

const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"] as const satisfies readonly Effort[];

/** A background agent's tools' context: its chat's, stopped by its own signal, in its own worktree if it has one. */
export const subagentContext = (ctx: ToolContext, ask: SubagentAsk, signal: AbortSignal): ToolContext => ({ ...ctx, signal, ...(ask.place && { cwd: ask.place.cwd, worktreeLabel: ask.place.label }) });

/** A background agent's system prompt: a chat's, as a background agent's, saying it only reads, or that its worktree's its own. */
export function subagentSystem(own: ToolContext, ask: SubagentAsk): string {
  const readOnly = "You only read and search: files, the web and the user's chats. You can't change files or run commands, so report what you found.";
  const place = ask.place && `This worktree is your own, off the last commit of the agent that started you (its uncommitted changes aren't in it). Commit what you change before you end: that agent merges your branch, ${ask.place.branch}, to take your work.`;
  return [systemPrompt(own, true), ...(ask.readOnly ? [readOnly] : []), ...(place ? [place] : [])].join("\n\n");
}

/** A subagent's steps at most: a guard against one looping, not a limit to work within (a reply's: agent/loop.ts). */
export const SUBAGENT_STEPS = 200;
/** Said after a subagent's report when it ran out of steps (SUBAGENT_STEPS) before it ended, so its agent knows it's cut short. */
export const RAN_OUT = "[It ran out of steps before it finished.]";
/** How much of a background agent's conversation, as text, a follow-up's given (a coding agent's, whose own isn't kept). */
const MEMORY_CHARS = 60_000;

/** Who said a model's message, as a background agent's told of it in a follow-up. */
const WHO: Record<ModelMessage["role"], string> = { system: "System", user: "Asked", assistant: "You", tool: "Got" };

/** A part of a model's message, as text: its words, a tool's call and what came of it, a line each. */
function partText(part: Exclude<ModelMessage["content"], string>[number]): string {
  if (part.type === "text") return part.text;
  if (part.type === "tool-call") return `[${part.toolName} ${JSON.stringify(part.input ?? {}).slice(0, 300)}]`;
  if (part.type === "tool-result") return `→ ${JSON.stringify(part.output).slice(0, 300)}`;
  return "";
}

/** A background agent's conversation as text: for an agent that can't take its messages (a coding agent's, or a follow-up's in another kind). */
export function memoryText(memory: Memory): string {
  if ("transcript" in memory) return memory.transcript;
  const said = memory.messages.map((m) => `${WHO[m.role]}: ${typeof m.content === "string" ? m.content : m.content.map(partText).filter(Boolean).join("\n")}`);
  return clip(said.join("\n\n"), MEMORY_CHARS);
}

/** A follow-up's prompt, given its background agent's conversation so far as text. */
export const followUp = (before: string, prompt: string): string => `You worked on this before. What you were asked, did and said:\n\n<earlier>\n${before}\n</earlier>\n\nNow:\n\n${prompt}`;

/** A subagent of the chat's model: its own loop, with the chat's tools but subagents and asking the user; its messages kept, for a follow-up. */
function backgroundAgentTools(ctx: ToolContext, store: Store) {
  return subagentTools(ctx, async (ask, { signal, said, keep }) => {
    const { readUIMessageStream, streamText, stepCountIs } = await import("ai");
    const own = subagentContext(ctx, ask, signal);
    const { prompt, before } = ask;
    const picked = ask.model !== null || ask.effort !== null ? await ctx.modelOf(ask.model, ask.effort) : null;
    const messages: ModelMessage[] = before && "messages" in before ? [...before.messages, { role: "user", content: prompt }] : [{ role: "user", content: before ? followUp(before.transcript, prompt) : prompt }];
    let words = "";
    try {
      const result = streamText({
        model: picked?.kind === "api" ? picked.model : ctx.model,
        system: subagentSystem(own, ask),
        messages,
        tools: createTools(own, store, { subagent: true, readOnly: ask.readOnly }),
        stopWhen: stepCountIs(SUBAGENT_STEPS),
        onStepFinish: ({ toolCalls }) => {
          if (own.cwd && toolCalls.length > 0) worktreeChanged(own.cwd);
        },
        abortSignal: signal,
      });
      for await (const log of readUIMessageStream({ stream: result.toUIMessageStream({ sendReasoning: false }) })) {
        said(log);
        words = log.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n\n");
      }
      const [report, steps, response] = await Promise.all([result.text, result.steps, result.responseMessages]);
      keep({ messages: [...messages, ...response] });
      return steps.length >= SUBAGENT_STEPS && steps.at(-1)?.finishReason === "tool-calls" ? `${report}\n\n${RAN_OUT}`.trim() : report;
    } catch (err) {
      // What it said before it was stopped or failed: a follow-up goes on from there.
      keep({ messages: [...messages, { role: "assistant", content: `${words}\n\n[${signal.aborted ? "It was stopped here." : "It failed here."}]`.trim() }] });
      throw err;
    }
  });
}

/**
 * The background agent tools (start_background_agent, message_background_agent): a subagent doing `work`, waited for, or
 * working on in the background, its report coming to this chat as it ends (agent/reports.ts); and, once one's ended, a
 * follow-up to it, going on from its conversation, set up as it was, a run (an id) of its own. One with a worktree of its own
 * has it made as its run starts (off this chat's worktree's last commit), and, as it ends, deleted if it changed nothing in
 * it, else kept, its report saying where (backgroundWorktrees.ts); a follow-up goes on in it.
 */
export function subagentTools(ctx: ToolContext, work: SubagentWork) {
  type Options = { abortSignal?: AbortSignal; toolCallId: string };
  /** Its run in its own worktree, if it has one: made (again, if its last was deleted), and what's left of it said after its report. */
  const placed = (title: string, ask: Omit<SubagentAsk, "place">, setup: SubagentSetup) => async (running: SubagentRunning) => {
    if (setup.worktree === "here") return work({ ...ask, place: null }, running);
    if (!ctx.cwd) throw new Error("This chat has no folder, so a background agent of its can't have a worktree of its own.");
    if (!setup.made || !(await stillThere(setup.made))) setup.made = await backgroundWorktree(ctx.threadId, ctx.cwd, title);
    const made = setup.made;
    const place = { cwd: made.worktree.path, label: made.worktree.label, branch: made.worktree.branch ?? made.worktree.label };
    // However it ends: one it changed nothing in goes; what's kept is said after its report.
    try {
      const report = await work({ ...ask, place }, running);
      const left = await settle(made);
      return left ? `${report}\n\n${left}` : report;
    } catch (err) {
      await settle(made);
      throw err;
    }
  };
  const run = async (title: string, doing: (running: SubagentRunning) => Promise<string>, setup: SubagentSetup, { background, abortSignal, toolCallId }: Options & { background: boolean }) => {
    // Waited for: a run too, so its steps can be followed in its tab; stopped with the reply.
    if (!background) {
      const id = startSubagentTask(title, ctx.threadId, doing, { toolCallId, background: false, setup, stopWith: abortSignal ?? ctx.signal });
      return { id, report: await subagentReport(id) };
    }
    const id = startSubagentTask(title, ctx.threadId, doing, { toolCallId, background: true, setup, ended: (ended) => subagentEnded(ctx.threadId, ended) });
    return { id, note: "Working in the background: its report comes to you as it ends, so go on, or end your turn. stop_background stops it." };
  };
  const models = ctx.models.map((m) => m.id).join(", ");
  return {
    start_background_agent: tool({
      description:
        "Start a background agent (a helper with no chat of its own) for a self-contained piece of work: research across many files, a separate change, a review. It has your tools (but can't start background agents), works where you do unless you give it a worktree of its own, and returns only its final report; without run_in_background, your reply waits for it. It can't see this chat, so give it a complete prompt. With run_in_background, it works on while you go on, and its report comes to you as it ends ([agent report]), starting a turn of yours if you've ended yours: don't wait or check on it (check_background) unless you can't go on without it. stop_background stops it; message_background_agent asks it more once it's ended.",
      inputSchema: z.object({
        description: z.string().describe("A few words, shown to the user"),
        prompt: z.string().describe("Everything the background agent needs to know"),
        run_in_background: z.boolean().optional(),
        worktree: z
          .enum(["here", "new"])
          .optional()
          .describe("Where it works: here (the default), in your worktree, as you see it; or new, a git worktree of its own off your last commit (not your uncommitted changes), for a change of its own beside yours: one it changes is kept, its branch named in its report for you to merge, else it's deleted"),
        model: z.string().optional().describe(`Its model, if not yours (a cheaper one for a quick search, say): one of ${models}`),
        effort: z.enum(EFFORTS).optional().describe("How hard it thinks, if not as Settings has it for its model: one its model takes"),
        read_only: z.boolean().optional().describe("It only reads and searches (files, the web, the user's chats), changing nothing: for research and reviews"),
      }),
      execute: ({ description, prompt, run_in_background, worktree = "here", model, effort, read_only = false }, options) => {
        const setup: SubagentSetup = { model: model ?? null, effort: effort ?? null, readOnly: read_only, worktree, made: null };
        return run(description, placed(description, { prompt, before: null, model: setup.model, effort: setup.effort, readOnly: read_only }, setup), setup, { ...options, background: !!run_in_background });
      },
    }),
    message_background_agent: tool({
      description:
        "Ask a background agent you started more, once it's ended (finished, failed or stopped): it goes on from where it was, with all it did and said before, set up as it was (its worktree, model, effort), in a run of its own (a new id). Waited for, or with run_in_background, in the background, its report coming to you as it ends, as start_background_agent's does.",
      inputSchema: z.object({
        id: z.string().describe("Its id, as start_background_agent (or an earlier message to it) gave it, e.g. bg-1"),
        message: z.string().describe("What you ask of it now"),
        run_in_background: z.boolean().optional(),
      }),
      execute: ({ id, message, run_in_background }, options) => {
        const { title, memory, setup: was } = endedSubagent(id, ctx.threadId);
        const setup: SubagentSetup = was ?? { model: null, effort: null, readOnly: false, worktree: "here", made: null };
        return run(title, placed(title, { prompt: message, before: memory, model: setup.model, effort: setup.effort, readOnly: setup.readOnly }, setup), setup, { ...options, background: !!run_in_background });
      },
    }),
  };
}
