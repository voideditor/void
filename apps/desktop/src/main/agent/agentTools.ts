import { randomUUID } from "node:crypto";
import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { inheritedSettings } from "../../shared/chatSettings";
import type { Message, Thread, ThreadHead, Worktree } from "../../shared/types";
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
import { childrenOf, describe, familyOf, findChild, killTree, namedAgent, stoppedBy, stoppedEarly, tabNamesOf, waitFor } from "./agents";
import { tool, type TaskLead, type ToolContext } from "./context";
import { plainChatHistory } from "./plainChatHistory";
import { deliver } from "./reports";

const AGENT = z.string().trim().min(1).describe("Main, a tab name (Agent 1), a unique title or an id from list_agents");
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
    if (message.fromAgent) delete message.fromAgent.assignment;
    for (const part of message.parts ?? []) if (part.type === "steering-message") part.id = idOf(part.id);
    return message;
  });
}

function address(chat: ThreadHead, tab?: string) {
  return { id: chat.id, name: tab ?? chat.title, ...(chat.role === "background" && { background: true as const }) };
}

/** Keep the assignment with the message, not in the system prompt or a fork's inherited instructions. */
export function firstMessages(parent: Thread, prompt: string, fork: boolean | undefined, who: { now: number; name: string; parent: string }): Message[] {
  const copied = fork ? forkMessages(parent.messages) : [];
  const history = parent.mode === "spec" ? plainChatHistory(copied) : copied;
  const message = appMessage(prompt, [], who.now, { mode: "chat", messages: history });
  const assignment = `You are ${who.name}, started by ${who.parent}. Your final response goes to ${who.parent} automatically.`;
  message.fromAgent = { ...address(parent, who.parent), assignment };
  return [...history, message];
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
        "Start an agent in a visible tab on its own branch: a separate worktree with a copy of your current changes. Link its preview or chat when mentioning it. Final responses arrive together after all your agents finish; direct messages arrive immediately.",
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
        const source = await origin(lead);
        const { thread, tab } = await serialized(async () => {
          const tab = `Agent ${tabNamesOf(await childrenOf(store, me)).size + 1}`;
          const now = Date.now();
          const messages = firstMessages(me, prompt, fork, { now, name: tab, parent: "Main" });
          const thread: Thread = { id: randomUUID(), projectId: lead.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: name, createdAt: now, updatedAt: now, ...inheritedSettings(me, on), mode: "chat", role: "agent", parentId: me.id, owed: true, ...source, messages };
          await store.saveThread(thread);
          return { thread, tab };
        });
        track("branch_started");
        emit("state:changed");
        replyTo(thread.id);
        return { agent: name, tab, id: thread.id, branch: worktree.label, worktree: worktree.path, link: chatLink(thread.title, thread.id) };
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
        "Start a helper in this chat's Background tab. It shares your worktree by default; with worktree new it works separately, without your uncommitted changes. It can message agents but can't start them or ask the user. Its final response arrives with the others when all finish, or as the tool result with wait. Direct messages arrive immediately.",
      inputSchema: z.object({
        title: TITLE.describe('What it does, in a few words, e.g. "Find the callers": its name, shown to the user'),
        prompt: z.string().describe("Everything it needs to know: it can't see this chat unless you fork it"),
        fork: FORK,
        model: z.string().optional().describe(`Its model, if not this chat's: one of ${ctx.chatModels.map((m) => m.id).join(", ")}`),
        worktree: z.enum(["here", "new"]).optional().describe("Use here (the default) to share your worktree or new for a separate worktree."),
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
        const parent = me.role === "agent" ? namedAgent(await familyOf(store, me), me.id).tab ?? me.title : "Main";
        const kind = input.read_only ? "read-only background agent" : "background agent";
        const messages = firstMessages(me, input.prompt, input.fork, { now, name: `${kind} ${JSON.stringify(name)}`, parent });
        const thread: Thread = { id, projectId: me.projectId, ...place, title: name, createdAt: now, updatedAt: now, ...inheritedSettings(me, model), mode: "chat", role: "background", parentId: me.id, owed: true, ...(await origin(me)), startCall: toolCallId, ...(input.read_only && { readOnly: true as const }), ...(input.wait && { waited: true as const }), messages };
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

/** Only the agent that started a child can interrupt or close it. */
export function parentTools(ctx: ToolContext, store: Store) {
  return {
    interrupt_agent: tool({
      description: "Stop a direct child's turn without a report. Its own agents and commands continue. Resume with message_agent.",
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
        "Stop and archive a direct child, its agents and commands without a report. Its chat, worktree and branch are kept.",
      inputSchema: z.object({ agent: AGENT }),
      execute: async ({ agent }) => {
        const child = await findChild(store, await store.need(ctx.threadId), agent);
        const gone = await killTree(store, child);
        emit("state:changed");
        return { ...address(child), killed: gone.map((t) => t.title) };
      },
    }),
  };
}

/** Every participant uses the same addresses, even when it can't start or control other agents. */
export function familyTools(ctx: ToolContext, store: Store) {
  return {
    list_agents: tool({
      description: "List the other agents in this task, their names, relationships, status, results, previews and branches.",
      inputSchema: z.object({}),
      execute: async () => {
        const family = await familyOf(store, await store.need(ctx.threadId));
        const you = namedAgent(family, ctx.threadId);
        const agents = await Promise.all(family.filter((m) => m !== you).map((m) => describe(store, m.chat, m)));
        return { you: you.tab ?? you.chat.title, agents };
      },
    }),
    message_agent: tool({
      description: "Message anyone else in this task, including Main. It steers a working agent or starts a turn unless the user stopped it. Final responses go automatically to the agent that started the recipient, not the sender. Don't resend a final response here.",
      inputSchema: z.object({ agent: AGENT, message: z.string().trim().min(1), ...(ctx.spec && { items: ITEMS }) }),
      execute: async ({ agent, message }) => {
        const family = await familyOf(store, await store.need(ctx.threadId));
        const me = namedAgent(family, ctx.threadId);
        const target = namedAgent(family, agent);
        if (target === me) throw new Error("Choose another agent from list_agents.");
        const status = await deliver(target.chat.id, message, { fromAgent: address(me.chat, me.tab), parentId: target.parentId });
        return { sent: true, ...address(target.chat, target.tab), status, ...(status === "saved" && { note: "Saved without restarting the stopped chat." }) };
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
        "Ask this project's review bots to review the task now. They review a snapshot of uncommitted work if present, otherwise the task's commits, including its agents' branches. A reviewer runs relevant tests and reports problems for you to fix. It checks a given commit just once. You'll get their verdicts together in an [agent report] Reviewers finished message. With wait, get their verdicts in this call instead. " +
        // When (ReviewerTiming): the user's suggestion on each bot's page, as list_reviewers gives it (runs).
        "Run each bot when list_reviewers says it runs. On each pull request or major change: when a pull request review bot would run, but here, on this computer: before opening or merging each pull request (after integrating your agents' work), and with no pull request, before pushing or merging each major change (a feature or a real fix, not every small edit). When the session's work is finished: once it is. Those are the user's suggestions: what the user says in the chat, or a project memory, goes over them. Fix failures and rerun those reviewers. Tell the user what you can't fix.",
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
