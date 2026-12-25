import { randomUUID } from "node:crypto";
import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { inheritedSettings } from "../../shared/chatSettings";
import { FORKED } from "../../shared/reports";
import { isAgent } from "../../shared/sessions";
import type { Message, Thread, ThreadHead, Worktree } from "../../shared/types";
import { interrupt, isBusy, isGoing, replyTo } from "../ai";
import { track } from "../analytics";
import { noteBackgroundChat } from "../backgroundChats";
import { backgroundWorktree } from "../backgroundWorktrees";
import { emit } from "../ipc";
import { branchAt, forkOf } from "../forks";
import { createWorktree } from "../git";
import { serialized } from "../layout";
import { worktreeChanged } from "../status";
import { appMessage, branchName } from "../messages";
import { origin } from "../origin";
import { listed, runReviewers, writeInstructions } from "../reviewAsks";
import type { Store } from "../store";
import { childrenOf, describe, familyOf, findChild, killTree, namedAgent, stoppedBy, stoppedEarly, waitFor } from "./agents";
import { tool, type TaskLead, type ToolContext } from "./context";
import { deliver } from "./reports";

/**
 * What each tool says of itself, to the AI, is written as you'd explain it to a person (the user's call, Dec 23: "can you
 * write like you would to me instead of writing weird formal curt copy"): what it does, when to use it (and what to use
 * instead), and what comes back, in whole sentences. A chat with its own tab is a session, never a task.
 */
const ANYONE = z.string().trim().min(1).describe('Who to send it to: "Main", an agent\'s name (the title on its tab or card), or its id from list_agents. Use the id if two of them share a name.');
const YOURS = z.string().trim().min(1).describe("The agent's name (the title on its tab or card), or its id from list_agents. Use the id if two of them share a name.");
const FORK = z.boolean().optional().describe("Set this to give it a copy of this whole conversation before your prompt, so it knows everything you know. Without it, your prompt is all it has to go on.");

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

/**
 * Keep the assignment with the message, not in the system prompt or a fork's inherited instructions. `copied`: it works in a
 * copy of its parent's worktree (start_agent's), told by a line before the assignment (forkLine).
 */
export function firstMessages(parent: Thread, prompt: string, fork: boolean | undefined, who: { now: number; name: string; parent: string; copied?: boolean }): Message[] {
  const history = fork ? forkMessages(parent.messages) : [];
  const message = appMessage(prompt, [], who.now);
  const assignment = `You are ${who.name}, started by ${who.parent}. Your final response goes to ${who.parent} automatically.`;
  message.fromAgent = { ...address(parent, who.parent), assignment };
  return [...history, ...(who.copied ? [appMessage(forkLine(parent), [], who.now)] : []), message];
}

/** What the agents a chat starts call it: its title (an agent's, as its tab has it), or Main (its session's own, or a side chat's family's). */
const starterName = (me: ThreadHead) => (isAgent(me) ? me.title : "Main");

/**
 * A new tab's line of where its files came from (docs/design.md, Agents): the chat it was made under, whose worktree its own
 * is a copy of (branchOf), named as its agents call it (Main) and linked as an agent's report is: on screen, “Forked worktree
 * from” and that chat by its title, opening to what that means. It wakes nobody: the tab's agent reads it with its first message.
 */
export function forkLine(parent: ThreadHead): string {
  const name = starterName(parent);
  return [
    `[agent report] ${name} ${FORKED}`,
    "",
    `- Chat: ${chatLink(parent.title, parent.id)}`,
    "",
    // Words for the user too, who sees that chat by its title over them, never as Main.
    "This chat works in a copy of that chat's worktree, made with this chat: its files as they were then, uncommitted changes too, on a branch of its own. Those uncommitted changes were made there, not in this chat, and neither sees what the other changes after that.",
  ].join("\n");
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
 * A branch off a worktree (docs/design.md, A task): a worktree of its as it is, its uncommitted changes too (a copy: what's
 * done in it after isn't in this one), named after `title`, made as new worktrees are (the copy-on-write tool, unless
 * Settings says Git default), and marked as made off it (`layout.branches`), what its work's compared with. Whose tab works
 * in it is the tab's own link, never this. Its work starts off that worktree's branch, its files as they were copied
 * (forks.ts): the uncommitted changes it was copied with aren't its work.
 */
export async function branchOf(store: Store, repo: string, task: string, title: string): Promise<Worktree> {
  const worktree = await createWorktree(repo, branchName(title), await store.worktreesFolder(), { from: task, changes: true, mode: await store.worktreeMode() });
  const fork = await forkOf(worktree.path, await branchAt(task), true);
  await serialized(async () => {
    const layout = await store.layout();
    layout.branches[worktree.path] = task;
    if (fork) layout.forks[worktree.path] = fork;
    await store.saveLayout(layout);
  });
  // A status read before it was marked counted it as one of its own, the copied changes its: read it again.
  worktreeChanged(worktree.path);
  return worktree;
}

/** Any chat's that leads agents (lead.ts): its agents (each on a branch of its own: a worktree of where it works as it was then, uncommitted changes too); and a session's own chat's (Main), its project's reviewers. */
export function leadTools(ctx: ToolContext, store: Store, lead: TaskLead) {
  const { repo, task } = lead;
  return {
    start_agent: tool({
      description:
        "Start a new session to work on something alongside you. It's a persistent session that the user can see: it gets its own tab next to yours and its own row under yours in their sidebar, and they can open it, watch it work and talk to it. It's still there after it finishes, so you or the user can pick it up again later.\n\n" +
        "Use it when a piece of work deserves its own session, like a feature, a fix or an investigation the user will want to follow or come back to. For quick help that the user doesn't need to see as a session, use start_background_agent. For something you weren't asked to do, use propose_session, which asks the user first.\n\n" +
        "It starts right away in its own worktree, on a new branch, with a copy of your files as they are now, uncommitted changes included. After that, neither of you sees what the other changes. Carry on or end your turn while it works: its final answer comes to you by itself, and if you started several, their answers come together once they've all finished. If it messages you before then, you get that right away. When you mention it to the user, use the link you get back so they can open it.",
      inputSchema: z.object({
        title: z.string().describe('A short name for it: one to three words in sentence case, like "Settings page". The user sees it on its tab and in the sidebar, and its branch is named after it.'),
        prompt: z.string().describe("Its first message. Tell it everything it needs to do the work well, because it can't see this chat unless you set fork. If there'll be something to look at, ask it to start a preview (start_preview)."),
        fork: FORK,
        model: z.string().optional().describe(`The model it should use, if you want a different one from yours (${lead.model}). One of: ${ctx.chatModels.map((m) => m.id).join(", ")}`),
      }),
      execute: async ({ title, prompt, fork, model }) => {
        const me = await store.need(ctx.threadId);
        const name = await titleFor(store, me, title);
        const on = modelFrom(ctx, model, lead.model);
        const worktree = await branchOf(store, repo, task, name);
        const source = await origin(lead);
        const thread = await serialized(async () => {
          const now = Date.now();
          // Named as its tab is: its title (unique among its parent's: titleFor), never its place.
          const messages = firstMessages(me, prompt, fork, { now, name, parent: starterName(me), copied: true });
          // A tab under this chat, reporting to it, wherever it works (a session's own chat's, or an agent's: any depth).
          const made: Thread = { id: randomUUID(), projectId: lead.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: name, createdAt: now, updatedAt: now, ...inheritedSettings(me, on), parentId: me.id, owed: true, ...source, messages };
          await store.saveThread(made);
          return made;
        });
        track("branch_started");
        emit("state:changed");
        replyTo(thread.id);
        return { agent: name, id: thread.id, branch: worktree.label, worktree: worktree.path, link: chatLink(thread.title, thread.id) };
      },
    }),
    // They review the session's work, its agents' branches too: Main's to run, before it merges.
    ...(ctx.main && reviewerTools(ctx, lead)),
  };
}

/** Any chat's but a background agent's: a background agent of its own, which works beside it, in its worktree or its own. */
export function backgroundTools(ctx: ToolContext, store: Store) {
  return {
    start_background_agent: tool({
      description:
        "Start a helper that works in the background while you carry on. It isn't a session: the user sees it as a card in this chat's Background tab, and it has no tab or sidebar row of its own.\n\n" +
        `Use it for quick, contained help, like finding something in the code, looking something up or checking your work.${ctx.lead ? " If the work deserves a session that the user can open and come back to, use start_agent instead." : ""}\n\n` +
        "It works in your worktree, so you see each other's changes as you make them. Set worktree to new if it should work separately, in which case it starts without your uncommitted changes. It can message other agents, but it can't start any or ask the user anything. When it finishes, its final answer comes to you by itself, and if you started several, their answers come together once they've all finished. If it messages you before then, you get that right away.",
      inputSchema: z.object({
        title: z.string().describe('A short name for what it\'s doing, like "Find the callers". The user sees it on its card.'),
        prompt: z.string().describe("Its first message. Tell it everything it needs to know, because it can't see this chat unless you set fork."),
        fork: FORK,
        model: z.string().optional().describe(`The model it should use, if you want a different one from yours. One of: ${ctx.chatModels.map((m) => m.id).join(", ")}`),
        worktree: z.enum(["here", "new"]).optional().describe('Where it works: "here" (the default) is your own worktree, and "new" is a separate one of its own.'),
        read_only: z.boolean().optional().describe("Set this for research and reviews. It can read and search files, the web and the user's chats, but it can't change anything."),
        wait: z.boolean().optional().describe("Set this to wait for it and get its answer as this call's result. Only worth it for a quick answer you can't carry on without."),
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
        const kind = input.read_only ? "read-only background agent" : "background agent";
        const messages = firstMessages(me, input.prompt, input.fork, { now, name: `${kind} ${JSON.stringify(name)}`, parent: starterName(me) });
        const thread: Thread = { id, projectId: me.projectId, ...place, title: name, createdAt: now, updatedAt: now, ...inheritedSettings(me, model), role: "background", parentId: me.id, owed: true, ...(await origin(me)), startCall: toolCallId, ...(input.read_only && { readOnly: true as const }), ...(input.wait && { waited: true as const }), messages };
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
      description:
        "Stop what one of your agents is doing right now, without closing it. Use this when it's gone off track, or when you don't need what it's working on any more. It keeps its chat and everything it's done, and you can get it going again with message_agent. Any background agents and commands it started keep running. You won't get an answer for the work you stopped. This only works on agents directly under you, not on the ones under them.",
      inputSchema: z.object({ agent: YOURS }),
      execute: async ({ agent }) => {
        const child = await findChild(store, await store.need(ctx.threadId), agent);
        if (isBusy(child.id) || child.failed?.offline) {
          // A reply going ends, and its end says who stopped it; one only asked for, or waiting for the connection, never starts,
          // so nothing ends.
          const going = isGoing(child.id);
          stoppedBy(child.id, "parent");
          await interrupt(child.id);
          await store.update(child.id, (t) => {
            t.stopped = { at: Date.now(), by: "parent" };
            delete t.failed;
          });
          if (!going) await stoppedEarly(store, child.id);
        }
        return { stopped: true, agent: await describe(store, (await store.thread(child.id)) ?? child) };
      },
    }),
    kill_agent: tool({
      description:
        "Stop one of your agents for good and archive it, along with any agents and commands it started. Its tab or card goes away, but nothing is lost: its chat, worktree and branch are kept, and the user can restore it from Settings. Use this when nobody needs it open any more. If you only want it to stop for now, use interrupt_agent. You won't get an answer from it. This only works on agents directly under you, not on the ones under them.",
      inputSchema: z.object({ agent: YOURS }),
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
      description:
        "See everyone you're working with: Main (this session's first chat), the sessions under it (its other tabs), and the background agents each of them started. For each one you get its name and id, how it's related to you and who started it, whether it's still working, its latest answer, its previews, and its branch if it has its own.",
      inputSchema: z.object({}),
      execute: async () => {
        const family = await familyOf(store, await store.need(ctx.threadId));
        const you = namedAgent(family, ctx.threadId);
        const agents = await Promise.all(family.filter((m) => m !== you).map((m) => describe(store, m.chat, m)));
        return { you: you.tab ?? you.chat.title, agents };
      },
    }),
    message_agent: tool({
      description:
        "Send a message to someone you're working with: Main, one of the sessions under it, or a background agent. If they're working, they read it as they go. If they've finished, it gets them working again. The exception is an agent the user stopped: your message is saved in its chat, but it won't start again until the user wants it to. When it's done, its answer goes to whoever started it, which might not be you. You don't need this tool to hand in your own work, because your final answer is delivered for you.",
      inputSchema: z.object({ agent: ANYONE, message: z.string().trim().min(1).describe("What you want to tell them. They can see it's from you.") }),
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
      description:
        "See this project's review bots. For each one you get its name, what it checks, which merge the user wants it run before (runs), and what it last said about this session's work. To have them review something, use run_reviewers.",
      inputSchema: z.object({}),
      execute: async () => ({ reviewers: await listed(lead) }),
    }),
    run_reviewers: tool({
      description:
        "Ask this project's review bots to look over this session's work. If you have uncommitted changes, they review those. If you don't, they review the session's commits, including the branches of the sessions under it. Each bot runs the tests that matter and tells you what needs fixing, and it only checks the same commit once. Their verdicts come to you together, in a message that starts with \"[agent report] Reviewers finished\", or as this call's result if you set wait.\n\n" +
        // When: the branch each bot's page picks, as the system prompt (botLines) and list_reviewers (runs) give it.
        "The user would like each bot run before work is merged into the branch they picked for it (runs, in list_reviewers). If they tell you something different in the chat, go with that. Fix what the bots find and run those ones again, and tell the user about anything you can't fix.",
      inputSchema: z.object({
        reviewers: z.array(z.string()).optional().describe("The bots to run, by their names from list_reviewers. Leave this out to run them all."),
        wait: z.boolean().optional().describe("Set this to wait for the verdicts here, instead of getting them in a message later."),
        timeout_seconds: z.number().int().min(30).max(1800).optional().describe("If you set wait, the longest to wait, in seconds (900 by default)."),
      }),
      execute: async ({ reviewers, wait = false, timeout_seconds = 900 }, { abortSignal }) =>
        runReviewers(lead, ctx.threadId, { names: reviewers, wait, timeoutMs: timeout_seconds * 1000, signal: abortSignal ?? ctx.signal }),
    }),
    set_reviewer_instructions: tool({
      description:
        "Save new instructions for one of this project's review bots. They're what it checks in every commit it reviews. Only do this when the user has asked you to write or change them, and save the version they agreed to.",
      inputSchema: z.object({
        reviewer: z.string().describe("The bot's name, from list_reviewers."),
        instructions: z.string().describe("Its full instructions. They replace the ones it has now."),
      }),
      execute: async ({ reviewer, instructions }) => writeInstructions(lead.projectId, reviewer, instructions),
    }),
  };
}
