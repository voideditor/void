import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { ENDED, SAYS } from "../../shared/reports";
import { isSideChat, type Thread, type Worktree } from "../../shared/types";
import { interrupt, replyFailed, replyingThreads, replyTo, startsInSpec, type ReplyOutcome } from "../ai";
import { track } from "../analytics";
import { exec } from "../children";
import * as data from "../data";
import { createWorktree, listWorktrees } from "../git";
import { emit } from "../ipc";
import { serialized } from "../layout";
import { branchName, userMessage } from "../messages";
import { origin } from "../origin";
import { previewsOf } from "../previews";
import { pendingRequests } from "../requests";
import { makeReviewer, messageReviewer, reviewersOf, runReviewers } from "../reviewers";
import type { Store } from "../store";
import { clip, runningSubagents, stopWorkOf } from "../tasks";
import { tool, type TaskLead, type ToolContext } from "./context";
import { report, reportAll, reportsHeld, shown } from "./reports";

const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;

/**
 * Where a task's agent is: waiting on the user; working (replying, about to, or with background agents at work, whose
 * reports start its next turn); failed (its reply couldn't go on: no key, an error); or done.
 */
function stateOf(chats: Thread[]): "waiting" | "working" | "failed" | "done" {
  const waiting = new Set(pendingRequests().map((r) => r.threadId));
  if (chats.some((c) => waiting.has(c.id))) return "waiting";
  const busy = new Set(replyingThreads());
  const subagents = runningSubagents();
  const unanswered = chats.filter((c) => c.messages.at(-1)?.role === "user");
  if (chats.some((c) => busy.has(c.id) || (subagents[c.id] ?? 0) > 0) || unanswered.some((c) => !replyFailed(c.id))) return "working";
  return unanswered.length > 0 ? "failed" : "done";
}

/** A worktree's chats, newest first: a side chat is no agent's (docs/design.md, A side chat). */
const chatsIn = async (store: Store, worktree: string) => (await store.threads()).filter((t) => t.worktreePath === worktree && !t.archivedAt && !isSideChat(t)).sort((a, b) => b.updatedAt - a.updatedAt);

/** The task's agents (each a branch of its own: its worktree, and its chat), each as list_agents has it, and one found by name. */
function agentsOf(store: Store, { repo, task }: TaskLead) {
  const branches = async () => {
    const layout = await store.layout();
    return (await listWorktrees(repo)).filter((w) => layout.branches[w.path] === task);
  };
  const info = async (w: Awaited<ReturnType<typeof branches>>[number]) => {
    const chats = await chatsIn(store, w.path);
    const last = chats.at(0);
    const state = stateOf(chats);
    const [ahead, status] = await Promise.all([git(task, "rev-list", "--count", `HEAD..${w.branch ?? w.label}`).catch(() => "0"), git(w.path, "status", "--porcelain").catch(() => "")]);
    const lastReply = clip([...(last?.messages ?? [])].reverse().find((m) => m.role === "assistant")?.text ?? "", 4000);
    const link = last ? chatLink(last.title, last.id) : null;
    const previews = await previewsOf(chats.map((c) => c.id));
    return { agent: last?.title ?? "", branch: w.label, worktree: w.path, link, previews, state, lastReply, commitsAhead: Number(ahead.trim()) || 0, uncommitted: status.split("\n").filter(Boolean).length };
  };
  /** An agent by its title (start_agent's), its branch, or its worktree: its worktree and chats. */
  const find = async (name: string) => {
    const all = await Promise.all((await branches()).map(async (worktree) => ({ worktree, chats: await chatsIn(store, worktree.path) })));
    const found = all.find(({ worktree: w }) => w.label === name || w.branch === name || w.path === name) ?? all.find(({ chats }) => chats.at(0)?.title === name);
    if (!found) throw new Error(`This task has no agent ${name}: list_agents lists them.`);
    const chat = found.chats.at(0);
    if (!chat) throw new Error(`${name} has no chat.`);
    return { worktree: found.worktree, chat, chats: found.chats };
  };
  return { branches, find, list: async () => Promise.all((await branches()).map(info)) };
}
type Agent = Awaited<ReturnType<ReturnType<typeof agentsOf>["list"]>>[number];

/**
 * A task's agent's report (docs/design.md, A task): each turn of its that its Swarm Manager began (start_agent,
 * message_agent) ends with a message in the manager's chat from the app, not the user, "[agent report] Add the page
 * finished", then the agent as list_agents has it. Reports are held till none of the turns the manager began goes on, then
 * sent together, the last starting a turn of the manager's (one turn for them all, as Claude's sessions' notes wake the one
 * that started them): one that comes while the manager's replying waits for that reply to end, and goes then unless the
 * manager's seen the agent stopped since (list_agents, wait_for_agents, stop_agent); that reply stopped, it waits for the
 * manager's next turn (agent/reports.ts). None for a turn the user began, or stopped; one that leaves background agents
 * working goes on till their reports have been taken in.
 */
type Asked = { manager: string; lead: TaskLead };
const begun = new Map<string, Asked>();
/** Each manager's reports so far, held till none of the turns it began goes on. */
const batches = new Map<string, { of: string; at: number; text: string }[]>();
const sawStopped = (agents: Agent[]) => agents.forEach((a) => a.state !== "working" && shown(a.worktree));

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** An agent's report, as its manager reads it: how its turn ended, then what list_agents says of it, its last reply quoted. */
function reportOf(a: Agent): string {
  return [
    `[agent report] ${a.agent} ${ENDED[a.state]}`,
    "",
    ...(a.link ? [`- Chat: ${a.link}`] : []),
    ...(a.previews.length > 0 ? [`- Previews: ${a.previews.map((p) => p.link).join(", ")}`] : []),
    `- Branch: ${a.branch} (${counted(a.commitsAhead, "commit")} this branch doesn't have, ${counted(a.uncommitted, "uncommitted file")})`,
    ...(a.lastReply ? ["", "Its last reply:", "", a.lastReply.replace(/^/gm, "> ")] : []),
  ].join("\n");
}

/** The manager's reports held so far, once none of the turns it began goes on. */
async function sendBatch(manager: string): Promise<void> {
  if ([...begun.values()].some((a) => a.manager === manager)) return;
  const batch = batches.get(manager) ?? [];
  batches.delete(manager);
  if (batch.length > 0) await reportAll(manager, batch);
}

/**
 * A chat's reply ended: the reports held for it as it replied (agent/reports.ts: its agents', its background agents', its
 * manager's messages), then, an agent's in a turn its manager began, its own. Those first: one that starts its next turn has
 * it go on.
 */
export async function branchTurnEnded(threadId: string, outcome: ReplyOutcome): Promise<void> {
  // When it ended: what list_agents shows of it from now on is what the report says.
  const at = Date.now();
  await reportsHeld(threadId, outcome);
  const asked = begun.get(threadId);
  begun.delete(threadId);
  if (!asked) return;
  if (outcome !== "stopped") await reportTurn(threadId, asked, at);
  await sendBatch(asked.manager);
}

/**
 * The user stopped one of a chat's background agents or commands (Running's Stop): an agent whose turn waited only on that is
 * done now, though no turn of its ends, so its report goes as its turn's end would send it.
 */
export async function branchWorkStopped(threadId: string): Promise<void> {
  const asked = begun.get(threadId);
  if (!asked || replyingThreads().includes(threadId)) return;
  begun.delete(threadId);
  await reportTurn(threadId, asked, Date.now());
  await sendBatch(asked.manager);
}

/** A turn of an agent's that its manager began ended (`at`): its report, held with the manager's others, unless it goes on. */
async function reportTurn(threadId: string, asked: Asked, at: number): Promise<void> {
  const agent = await data.store.thread(threadId);
  if (!agent?.worktreePath || agent.archivedAt) return;
  const found = (await agentsOf(data.store, asked.lead).list()).find((a) => a.worktree === agent.worktreePath);
  if (!found) return;
  // It goes on (with what was sent it as it ended, or its background agents' reports): its report once it stops.
  if (found.state === "working") return void begun.set(threadId, asked);
  const held = (batches.get(asked.manager) ?? []).filter((r) => r.of !== found.worktree);
  batches.set(asked.manager, [...held, { of: found.worktree, at, text: reportOf(found) }]);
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

const AGENT = z.string().describe("Its title, as start_agent named it, or its branch");

/** A swarm manager's agents (each on a branch of its own: a worktree of the task's as it was then, uncommitted changes too) and reviewers. */
export function branchTools(ctx: ToolContext, store: Store, lead: TaskLead) {
  const { repo, task } = lead;
  const { list } = agentsOf(store, lead);
  return {
    start_agent: tool({
      description:
        "Start an agent for a part of this task that can go on beside the others. It gets a branch of its own: a new git worktree of this branch as it is now, with your work so far in it, committed or not (a copy: what you do after isn't in it), and a chat of its own there, whose first message is `prompt`. The user sees it as a tab on this task's page (Agent 1, Agent 2…) and can talk to it there. It can't see this chat. Its report comes to you once it ends its turn, with those of the other agents you set working, once they've all ended theirs ([agent report]); it can message you meanwhile. When it's done, merge its branch into this one. Gives its chat's link: put it in what you tell the user of it, and it opens its chat.",
      inputSchema: z.object({
        title: z.string().describe('What it\'s for, in a few words, e.g. "Add the settings page": its name (as the other tools take it), and its branch\'s'),
        prompt: z.string().describe("Everything it needs to do it, a preview to start if there's something to see (start_preview); it can't see this chat"),
        model: z.string().optional().describe(`Its model, if not this chat's (${lead.model}): one of ${ctx.chatModels.map((m) => m.id).join(", ")}`),
      }),
      execute: async ({ title, prompt, model = lead.model }) => {
        if (!ctx.chatModels.some((m) => m.id === model)) throw new Error(`There's no model ${model}: one of ${ctx.chatModels.map((m) => m.id).join(", ")}.`);
        const worktree = await branchOf(store, repo, task, title);
        const now = Date.now();
        const name = title.replace(/\n[\s\S]*/, "").trim().slice(0, 80);
        const thread: Thread = { id: randomUUID(), projectId: lead.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: name, createdAt: now, updatedAt: now, model, mode: (await startsInSpec("agent")) ? "spec" : "legacy", role: "agent", ...(await origin(lead)), messages: [userMessage(prompt, [], now, [])] };
        await store.saveThread(thread);
        track("branch_started");
        emit("state:changed");
        begun.set(thread.id, { manager: ctx.threadId, lead });
        replyTo(thread.id);
        return { agent: name, branch: worktree.label, worktree: worktree.path, link: chatLink(thread.title, thread.id) };
      },
    }),
    ...reviewerTools(ctx, store, task),
    list_agents: tool({
      description:
        "This task's agents: for each, whether it's working, waiting on the user, done, or failed (message it to try again); its last reply; its branch, the commits it has that this branch doesn't, and its uncommitted files; and its chat's link and its previews' (start_preview's), for what you tell the user of it.",
      inputSchema: z.object({}),
      execute: async () => {
        const all = await list();
        sawStopped(all);
        return { agents: all };
      },
    }),
    wait_for_agents: tool({
      description: "Wait until this task's agents stop working (done, waiting on the user, or failed), then list them as list_agents does. Only when you can't go on without one sooner: their reports come to you anyway once they've all ended their turns.",
      inputSchema: z.object({
        agents: z.array(z.string()).optional().describe("Only these, by title or branch; by default, all of them"),
        timeout_seconds: z.number().int().min(10).max(1800).optional().describe("How long to wait at most (default 600)"),
      }),
      execute: async ({ agents: only, timeout_seconds = 600 }, { abortSignal }) => {
        const end = Date.now() + timeout_seconds * 1000;
        for (;;) {
          const all = await list();
          const working = (only?.length ? all.filter((a) => only.includes(a.agent) || only.includes(a.branch)) : all).some((a) => a.state === "working");
          if (!working || Date.now() >= end) {
            sawStopped(all);
            return { timedOut: working, agents: all };
          }
          await delay(2000, undefined, { signal: abortSignal ?? ctx.signal }).catch(() => {
            throw new Error("Stopped.");
          });
        }
      },
    }),
    ...steeringTools(ctx, store, lead),
  };
}

/** A swarm manager's say over its agents as they work: messaging one (now, or once its turn ends), and stopping one. */
function steeringTools(ctx: ToolContext, store: Store, lead: TaskLead) {
  const { find, list } = agentsOf(store, lead);
  return {
    message_agent: tool({
      description: "Message one of this task's agents, as the user would in its tab: to steer it, answer what it asked you, ask more of it, or have it try again. If it's working, it gets your message once its turn ends. Its report comes to you as start_agent's does.",
      inputSchema: z.object({ agent: AGENT, message: z.string() }),
      execute: async ({ agent, message }) => {
        const { chat } = await find(agent);
        const working = replyingThreads().includes(chat.id);
        begun.set(chat.id, { manager: ctx.threadId, lead });
        // As a report comes (agent/reports.ts): now, starting its turn; or, while it's replying, once that reply ends.
        await report(chat.id, `message ${randomUUID()}`, Date.now(), message);
        return working ? { queued: true, note: "It's working: it gets your message once its turn ends." } : { sent: true };
      },
    }),
    stop_agent: tool({
      description:
        "Stop one of this task's agents: its turn, as the user's Stop in its tab would, and the background agents and commands it started (not its previews). It sends you no report for that turn; this gives where it is now, as list_agents does. message_agent sets it working again.",
      inputSchema: z.object({ agent: AGENT }),
      execute: async ({ agent }) => {
        const { worktree, chats } = await find(agent);
        // Not the manager's turn any more: no report of it, and the others' aren't held for it. Its turn first (a background
        // agent its reply waits on stops with it), then what it left working in the background.
        for (const c of chats) begun.delete(c.id);
        await Promise.all(chats.map((c) => interrupt(c.id)));
        await Promise.all(chats.map((c) => stopWorkOf(c.id)));
        await sendBatch(ctx.threadId);
        const now = (await list()).find((a) => a.worktree === worktree.path);
        shown(worktree.path);
        return { stopped: true, agent: now };
      },
    }),
  };
}

/** A task's own chat: its Swarm Manager's (the agent that leads it), as start_reviewer finds it: none, null. */
async function managerOf(store: Store, chat: Thread): Promise<Thread | null> {
  if (chat.taskId) return (await store.thread(chat.taskId)) ?? null;
  const task = chat.worktreePath ? (await store.layout()).branches[chat.worktreePath] : undefined;
  return task ? ((await chatsIn(store, task)).find((t) => !t.role) ?? null) : null;
}

/** A task's agent's: a message to its Swarm Manager as it works (docs/design.md, A task). */
export function agentTools(ctx: ToolContext, store: Store) {
  return {
    message_manager: tool({
      description:
        "Message this task's Swarm Manager (the agent that leads it and set you working) as you work: a question only it can answer, a decision that's its to make, something that blocks you, or what it needs to know before your turn ends. It gets it at once, or, if it's working, once its turn ends, and can answer with a message of its own, which you get once your turn ends. Your last reply still goes to it as your report when you end a turn it began: don't send that here.",
      inputSchema: z.object({ message: z.string() }),
      execute: async ({ message }) => {
        const me = await store.thread(ctx.threadId);
        const manager = me && (await managerOf(store, me));
        if (!me || !manager) throw new Error("This chat has no Swarm Manager to message.");
        const text = [`[agent report] ${me.title} ${SAYS}`, "", `- Chat: ${chatLink(me.title, me.id)}`, "", "Its message:", "", message.trim().replace(/^/gm, "> ")].join("\n");
        const working = replyingThreads().includes(manager.id);
        await report(manager.id, `message ${randomUUID()}`, Date.now(), text);
        return working ? { queued: true, note: "It's working: it gets your message once its turn ends." } : { sent: true };
      },
    }),
  };
}

/** The task's reviewer agents: adding one, following them, having them review, and talking to them. */
function reviewerTools(ctx: ToolContext, store: Store, task: string) {
  return {
    start_reviewer: tool({
      description:
        "Add a reviewer agent to this task: it only reads, and once the task's other agents (you too) have finished (or, with `when` pr, once the task's pull request is open, and on each new commit to it), it reviews the task's work against `instructions`, what it checks; what it fails comes back to you as a message. The user sees it as a tab with a magnifier, where they can change when it runs and save it to the project (every task's there). Gives its chat's link.",
      inputSchema: z.object({
        instructions: z.string().describe('What it checks, e.g. "Check that each new page has a test, and nothing logs a secret"'),
        when: z.enum(["done", "pr"]).optional().describe("When it reviews: once the task's other agents finish (done, the default), or once the task's pull request is open and on each new commit to it (pr)"),
      }),
      execute: async ({ instructions, when }) => {
        const manager = (await chatsIn(store, task)).find((t) => !t.role);
        if (!manager) throw new Error("This task has no Swarm Manager.");
        const made = await makeReviewer(manager, instructions, await startsInSpec("reviewer"), when ? { when } : {});
        emit("state:changed");
        return { link: chatLink("Reviewer", made.id) };
      },
    }),
    list_reviewers: tool({
      description: "This task's reviewer agents: each by its tab's name (Reviewer 1…), where it runs (here, or on every pull request), whether it's reviewing now, its last verdict and its last reply.",
      inputSchema: z.object({}),
      execute: async () => ({ reviewers: await reviewersOf(task) }),
    }),
    run_reviewers: tool({
      description:
        "Have this task's reviewers that run here review the work now, as often as you like (not only once the agents finish): each is given the changes since the task's base branch, and you get each one's verdict once it's given (passed, or failed with what it found).",
      inputSchema: z.object({
        reviewers: z.array(z.string()).optional().describe("Only these, by name (Reviewer 1…); by default, all that run here"),
        timeout_seconds: z.number().int().min(30).max(1800).optional().describe("How long to wait at most (default 900)"),
      }),
      execute: async ({ reviewers, timeout_seconds = 900 }, { abortSignal }) => ({ verdicts: await runReviewers(task, reviewers, abortSignal ?? ctx.signal, timeout_seconds * 1000) }),
    }),
    message_reviewer: tool({
      description: "Say something to one of this task's reviewers in its chat (to ask it something, or what to look at), which it answers there; its answer shows in list_reviewers.",
      inputSchema: z.object({ reviewer: z.string().describe("Its name, e.g. Reviewer 1"), message: z.string() }),
      execute: async ({ reviewer, message }) => {
        await messageReviewer(task, reviewer, message);
        return { sent: true };
      },
    }),
  };
}
