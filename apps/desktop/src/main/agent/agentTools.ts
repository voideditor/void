import { randomUUID } from "node:crypto";
import type { ToolSet } from "ai";
import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { inheritedSettings } from "../../shared/chatSettings";
import type { Message, Thread, Worktree } from "../../shared/types";
import { interrupt, isBusy, isGoing, replyTo } from "../ai";
import { track } from "../analytics";
import { noteBackgroundChat } from "../backgroundChats";
import { backgroundWorktree } from "../backgroundWorktrees";
import { emit } from "../ipc";
import { createWorktree } from "../git";
import { serialized } from "../layout";
import { appMessage, branchName } from "../messages";
import { origin } from "../origin";
import { listed, runReviewers, writeInstructions } from "../reviewAsks";
import type { Store } from "../store";
import { childrenOf, describe, familyOf, findChild, killTree, parentOf, saysText, stoppedBy, stoppedEarly, tabNamesOf, waitFor } from "./agents";
import { tool, type TaskLead, type ToolContext } from "./context";
import { plainChatHistory } from "./plainChatHistory";
import { deliver } from "./reports";

/** The tools agents talk to each other with (docs/design.md, Agents): a parent's to its children, a child's to its parent. */

const AGENT = z.string().describe("Its id, its title, or its tab's name (Agent 1)");
const FORK = z.boolean().optional().describe("It starts as a copy of this chat, then the prompt, so it knows all you do (else only its prompt)");
const TITLE = z.string().describe('What it does, in a few words, e.g. "Add the settings page": its name');
/** The spec's items handed to it, read back from the call by the page (shared/specState.ts): in progress while it works. */
const ITEMS = z.array(z.number().int().positive()).optional().describe("The spec's items this hands it, by their numbers. They show in progress while it works.");

/** Message ids are unique across shared chats. A fork copies the conversation, never its parent's undo history or checkpoints. */
function forkMessages(messages: Message[]): Message[] {
  const ids = new Map<string, string>();
  const idOf = (id: string) => {
    const copy = ids.get(id) ?? randomUUID();
    ids.set(id, copy);
    return copy;
  };
  return messages.map(({ edit: _, checkpoint: _checkpoint, ...original }) => {
    const message = structuredClone(original);
    message.id = idOf(message.id);
    message.inheritedFromFork = true;
    for (const part of message.parts ?? []) if (part.type === "steering-message") part.id = idOf(part.id);
    return message;
  });
}

/** Agents work in Chat. A fork keeps its parent's history, including tool calls, without numbering the agent's messages. */
export function firstMessages(parent: Thread, prompt: string, fork: boolean | undefined, now: number): Message[] {
  const copied = fork ? forkMessages(parent.messages) : [];
  const history = parent.mode === "spec" ? plainChatHistory(copied) : copied;
  return [...history, appMessage(prompt, [], now, { mode: "chat", messages: history })];
}

/** A child's title: its first line, cut short; refused if another of the parent's has it, so each can be named. */
async function titleFor(store: Store, parent: Thread, title: string): Promise<string> {
  const name = title.replace(/\n[\s\S]*/, "").trim().slice(0, 80);
  if (!name) throw new Error("Give it a title.");
  if ((await childrenOf(store, parent)).some((c) => c.title === name)) throw new Error(`You have an agent called ${name} already: give this one another title.`);
  return name;
}

/** The model asked for, if it's one the user has. */
function modelFrom(ctx: ToolContext, model: string | undefined, otherwise: string | undefined): string | undefined {
  if (model !== undefined && !ctx.chatModels.some((m) => m.id === model)) throw new Error(`There's no model ${model}: one of ${ctx.chatModels.map((m) => m.id).join(", ")}.`);
  return model ?? otherwise;
}

/**
 * A branch of the task's (docs/design.md, A task): a worktree of its as it is, its uncommitted changes too (a copy: what's
 * done in the task's after isn't in it), named after `title`, made as new worktrees are (the copy-on-write tool, unless
 * Settings says Git default), and marked as the task's (`layout.branches`), which shows it among the task's.
 */
export async function branchOf(store: Store, repo: string, task: string, title: string): Promise<Worktree> {
  const worktree = await createWorktree(repo, branchName(title), await store.worktreesFolder(), { from: task, changes: true, mode: await store.worktreeMode() });
  await serialized(async () => {
    const layout = await store.layout();
    layout.branches[worktree.path] = task;
    await store.saveLayout(layout);
  });
  return worktree;
}

/** A task's Main agent's: its agents (each on a branch of its own: a worktree of the task's as it was then, uncommitted changes too), and its reviewers. */
export function leadTools(ctx: ToolContext, store: Store, lead: TaskLead) {
  const { repo, task } = lead;
  return {
    start_agent: tool({
      description:
        "Start an agent for a part of this task that can go on beside the others. It gets a branch of its own: a new git worktree of this branch as it is now, with your work so far in it, committed or not (a copy: what you do after isn't in it), and a chat of its own there, whose first message is `prompt`. The user sees it as a tab on this task's page (Agent 1, Agent 2…) and can talk to it there. It can't see this chat unless you fork it. Its report comes to you once its turn ends ([agent report]): its recap, then its final message, with those of the others you set working once they've all ended theirs; it can message you meanwhile. When it's done, merge its branch into this one. Gives its id, and its chat's link: put the link in what you tell the user of it, and it opens its chat.",
      inputSchema: z.object({
        title: TITLE.describe('What it\'s for, in a few words, e.g. "Add the settings page": its name, and its branch\'s'),
        prompt: z.string().describe("Everything it needs to do it, a preview to start if there's something to see (start_preview); it can't see this chat unless you fork it"),
        fork: FORK,
        model: z.string().optional().describe(`Its model, if not this chat's (${lead.model}): one of ${ctx.chatModels.map((m) => m.id).join(", ")}`),
        ...(ctx.spec && { items: ITEMS }),
      }),
      execute: async ({ title, prompt, fork, model }) => {
        const me = await store.need(ctx.threadId);
        const name = await titleFor(store, me, title);
        const on = modelFrom(ctx, model, lead.model);
        const worktree = await branchOf(store, repo, task, name);
        const now = Date.now();
        const thread: Thread = { id: randomUUID(), projectId: lead.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: name, createdAt: now, updatedAt: now, ...inheritedSettings(me, on), mode: "chat", role: "agent", parentId: me.id, owed: true, ...(await origin(lead)), messages: firstMessages(me, prompt, fork, now) };
        await store.saveThread(thread);
        track("branch_started");
        emit("state:changed");
        replyTo(thread.id);
        return { agent: name, id: thread.id, branch: worktree.label, worktree: worktree.path, link: chatLink(thread.title, thread.id) };
      },
    }),
    ...reviewerTools(ctx, lead),
  };
}

/** Any chat's but a background agent's: a background agent of its own, which works beside it, in its worktree or its own. */
export function backgroundTools(ctx: ToolContext, store: Store) {
  return {
    start_background_agent: tool({
      description:
        "Start a background agent: a helper with no tab (the user sees it as a card in this chat's Background tab), for a self-contained piece of work: research across many files, a separate change, a review, a check. It has your tools, but starting agents and talking to the user, and can't see this chat unless you fork it. It works in your worktree as you see it, or, with worktree new, in a git worktree of its own off your last commit (not your uncommitted changes), for a change of its own beside yours: it commits there, and you merge its branch. It returns one concise result automatically with the others when they finish. Keep working or end your turn. Only a blocker should interrupt you. Answer it with message_agent. With wait, your turn waits here instead, its report this call's result: only for a quick answer you can't go on without (several waited for in one step run side by side). message_agent asks it more, any time; stop_agent stops its turn; kill_agent stops all it's doing and closes it.",
      inputSchema: z.object({
        title: TITLE.describe('What it does, in a few words, e.g. "Find the callers": its name, shown to the user'),
        prompt: z.string().describe("Everything it needs to know: it can't see this chat unless you fork it"),
        fork: FORK,
        model: z.string().optional().describe(`Its model, if not this chat's: one of ${ctx.chatModels.map((m) => m.id).join(", ")}`),
        worktree: z.enum(["here", "new"]).optional().describe("Where it works: here (the default), in your worktree; or new, a git worktree of its own off your last commit, whose branch you merge"),
        read_only: z.boolean().optional().describe("It only reads and searches (files, the web, the user's chats), changing nothing: for research and reviews"),
        wait: z.boolean().optional().describe("Your turn waits for its report, this call's result: only for a quick answer you can't go on without"),
        ...(ctx.spec && { items: ITEMS }),
      }),
      execute: async (input, { toolCallId, abortSignal }) => {
        const me = await store.need(ctx.threadId);
        const name = await titleFor(store, me, input.title);
        const model = modelFrom(ctx, input.model, me.model);
        const id = randomUUID();
        if (input.worktree === "new" && !ctx.cwd) throw new Error("This chat has no folder, so a background agent of its can't have a worktree of its own.");
        const made = input.worktree === "new" && ctx.cwd ? await backgroundWorktree(id, ctx.cwd, name) : null;
        const now = Date.now();
        const place = made ? { worktreePath: made.path, worktreeLabel: made.label } : { worktreePath: ctx.cwd, worktreeLabel: ctx.worktreeLabel };
        const thread: Thread = { id, projectId: me.projectId, ...place, title: name, createdAt: now, updatedAt: now, ...inheritedSettings(me, model), mode: "chat", role: "background", parentId: me.id, owed: true, ...(await origin(me)), startCall: toolCallId, ...(input.read_only && { readOnly: true as const }), ...(input.wait && { waited: true as const }), messages: firstMessages(me, input.prompt, input.fork, now) };
        await store.saveThread(thread);
        noteBackgroundChat(id, me.id);
        emit("state:changed");
        const heard = input.wait ? waitFor(id, abortSignal ?? ctx.signal) : null;
        replyTo(id);
        if (heard) return { agent: name, id, report: await heard };
        return { agent: name, id, note: "Working in the background: its report comes to you once its turn ends, so go on, or end your turn." };
      },
    }),
  };
}

/** A parent's say over its children (agents and background agents alike) as they work: messaging, stopping, killing, listing. */
export function parentTools(ctx: ToolContext, store: Store) {
  return {
    message_agent: tool({
      description:
        "Message one of your agents or background agents: to steer it, answer what it asked you, ask more of it, or have it try again. If it's working, it takes it in at its next tool call or starts a follow-up turn. Otherwise it starts a turn, even if it was stopped. Its report comes to you once that turn ends.",
      inputSchema: z.object({ agent: AGENT, message: z.string(), ...(ctx.spec && { items: ITEMS }) }),
      execute: async ({ agent, message }) => {
        const me = await store.need(ctx.threadId);
        const child = await findChild(store, me, agent);
        const busy = isBusy(child.id);
        await deliver(child.id, message, me.id);
        return { sent: true, id: child.id, ...(busy && { note: "It will take this in at its next tool call or start a follow-up turn." }) };
      },
    }),
    stop_agent: tool({
      description:
        "Stop one of your agents' or background agents' turn, as the Stop button in its chat would: what it started (its own background agents, its commands) goes on. It sends you no report for that turn, and stays stopped till a message starts it again (message_agent). To stop all it's doing and close it: kill_agent.",
      inputSchema: z.object({ agent: AGENT }),
      execute: async ({ agent }) => {
        const child = await findChild(store, await store.need(ctx.threadId), agent);
        if (isBusy(child.id)) {
          // A reply going ends, and its end says who stopped it; one only asked for never starts, so nothing ends.
          const going = isGoing(child.id);
          stoppedBy(child.id, "parent");
          await interrupt(child.id);
          await store.update(child.id, (t) => void (t.stopped = { at: Date.now(), by: "parent" }));
          if (!going) await stoppedEarly(store, child.id);
        }
        return { stopped: true, agent: await describe(store, (await store.thread(child.id)) ?? child) };
      },
    }),
    kill_agent: tool({
      description:
        "Stop one of your agents or background agents and everything under it (its own background agents, its commands), and close it: archived, its chat, worktree and branch kept (an agent, the user can bring back or delete from Settings › Archived; a background agent goes with this chat). It sends you no report.",
      inputSchema: z.object({ agent: AGENT }),
      execute: async ({ agent }) => {
        const child = await findChild(store, await store.need(ctx.threadId), agent);
        const gone = await killTree(store, child);
        emit("state:changed");
        return { killed: gone.map((t) => t.title) };
      },
    }),
  };
}

/** Every agent's, background agents' too: its children, or its whole family, as they stand. */
export function listTool(ctx: ToolContext, store: Store) {
  return {
    list_agents: tool({
      description:
        "Your agents and background agents (those you started): for each, its id, title (and tab's name), kind, whether it's working, waiting on the user, blocked on you, stopped (and by whom), failed or done, how many background agents of its own are at work, its blocker or final message and any branch agent recap, its chat's link and previews, and, with a worktree of its own, its branch, the commits on it yours doesn't have, and its uncommitted files. With family, every agent in your family instead (the one that started you, your siblings, your children and theirs), each with how it's related to you: you can message, stop or kill only your own; reach the others through the agent that started them.",
      inputSchema: z.object({ family: z.boolean().optional().describe("Every agent in your family, not only yours") }),
      execute: async ({ family }) => {
        const me = await store.need(ctx.threadId);
        if (family) return { agents: await Promise.all((await familyOf(store, me)).map((f) => describe(store, f.chat, { relation: f.relation }))) };
        const children = await childrenOf(store, me);
        const tabs = tabNamesOf(children);
        return { agents: await Promise.all(children.map((c) => describe(store, c, { tab: tabs.get(c.id) }))) };
      },
    }),
  };
}

/** A blocked background turn ends here. Settlement delivers the question once, including for a parent using wait. */
const blocked = tool({
  description: "Use only when you cannot proceed without your parent's help after trying reasonable alternatives. Give the obstacle and the specific decision or input you need. This ends your turn. Never send plans, progress, findings or completion here.",
  inputSchema: z.object({
    blocker: z.string().trim().min(1).max(500).describe("What prevents further work and what you tried"),
    needed: z.string().trim().min(1).max(500).describe("The specific action or answer required from your parent"),
  }),
  execute: async () => ({ note: "End your turn now. Your question goes to your parent when this turn ends. Its answer will resume your work." }),
});

/** Only a task's branch agent can send free-form messages and write a separate recap. */
export function childTools(ctx: ToolContext, store: Store): ToolSet {
  if (ctx.background) return { message_parent: blocked };
  return {
    message_parent: tool({
      description:
        "Message the agent that started you (your parent) as you work: a question only it can answer, a decision that's its to make, something that blocks you, or what it needs to know before your turn ends. If it's working, it takes it in at its next tool call; if not, it starts its turn. It answers with a message of its own, which you take in the same way. Your report still goes to it as your turn ends: don't send that here.",
      inputSchema: z.object({ message: z.string() }),
      execute: async ({ message }) => {
        const me = await store.need(ctx.threadId);
        const parent = await parentOf(store, me);
        if (!parent) throw new Error("This chat has no parent to message.");
        await deliver(parent.id, saysText(me, message));
        return { sent: true };
      },
    }),
    wrap_up: tool({
      description:
        "End each turn with this, then your final message: your recap of the turn for the agent that started you, in two or three sentences: what you did, where it stands, and what isn't done or checked yet. It opens your report to it.",
      inputSchema: z.object({ recap: z.string().describe("Two or three sentences: what you did, where it stands, what isn't done") }),
      execute: async ({ recap }) => {
        await store.update(ctx.threadId, (t) => void (t.recap = recap.trim()));
        return { kept: true, note: "Now end your turn with your final message." };
      },
    }),
  };
}

/** The project's PR reviewer bots, run by this task's Main agent. */
function reviewerTools(ctx: ToolContext, lead: TaskLead) {
  return {
    list_reviewers: tool({
      description: "List this project's PR reviewers by name, with their instructions, when the user suggests running each (runs) and its latest verdict on this task. Use run_reviewers to ask them for a review.",
      inputSchema: z.object({}),
      execute: async () => ({ reviewers: await listed(lead) }),
    }),
    run_reviewers: tool({
      description:
        "Ask this project's review bots to review the task now. They review a snapshot of uncommitted work if present, otherwise the task's commits, including its agents' branches. A reviewer runs relevant tests and reports problems for you to fix. It checks a given commit just once. You'll get their verdicts together in an [agent report] Reviewers finished message. With wait, get their verdicts in this call instead.",
      inputSchema: z.object({
        reviewers: z.array(z.string()).optional().describe("Only these PR reviewers, by name from list_reviewers. Defaults to all of them."),
        wait: z.boolean().optional().describe("Wait for the verdicts instead of getting a report later"),
        timeout_seconds: z.number().int().min(30).max(1800).optional().describe("With wait, how long at most (default 900)"),
      }),
      execute: async ({ reviewers, wait = false, timeout_seconds = 900 }, { abortSignal }) =>
        runReviewers(lead, ctx.threadId, { names: reviewers, wait, timeoutMs: timeout_seconds * 1000, signal: abortSignal ?? ctx.signal }),
    }),
    set_reviewer_instructions: tool({
      description:
        "Save new instructions for one of this project's review bots (what it checks in each commit it reviews), by its name from list_reviewers. Only when the user asked you to write or change them, with the instructions they agreed to.",
      inputSchema: z.object({
        reviewer: z.string().describe("The bot's name, from list_reviewers"),
        instructions: z.string().describe("Its instructions in full: they replace what it has"),
      }),
      execute: async ({ reviewer, instructions }) => writeInstructions(lead.projectId, reviewer, instructions),
    }),
  };
}
