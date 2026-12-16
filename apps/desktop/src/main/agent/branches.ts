import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { chatLink } from "../../shared/chatLinks";
import { ENDED } from "../../shared/reports";
import { isSideChat, type Thread, type Worktree } from "../../shared/types";
import { replyFailed, replyingThreads, replyTo, startsInSpec, type ReplyOutcome } from "../ai";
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
import { reviewTask } from "../prReviews";
import { makeReviewer, messageReviewer, reviewersOf } from "../reviewers";
import type { Store } from "../store";
import { clip, runningSubagents } from "../tasks";
import { tool, type TaskLead, type ToolContext } from "./context";
import { report, reportsHeld, shown } from "./reports";

const git = async (cwd: string, ...args: string[]) => (await exec("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 })).stdout;

/**
 * Where a branch's agent is: waiting on the user; working (replying, about to, or with subagents in the background, whose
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

/** The task's branches (their worktrees), a worktree's chats (newest first), and each branch as list_branches has it. */
function branchesOf(store: Store, { repo, task }: TaskLead) {
  const branches = async () => {
    const layout = await store.layout();
    return (await listWorktrees(repo)).filter((w) => layout.branches[w.path] === task);
  };
  // A side chat is no branch's agent's (docs/design.md, A side chat).
  const chatsIn = async (worktree: string) => (await store.threads()).filter((t) => t.worktreePath === worktree && !t.archivedAt && !isSideChat(t)).sort((a, b) => b.updatedAt - a.updatedAt);
  const info = async (w: Awaited<ReturnType<typeof branches>>[number]) => {
    const chats = await chatsIn(w.path);
    const last = chats.at(0);
    const state = stateOf(chats);
    const [ahead, status] = await Promise.all([git(task, "rev-list", "--count", `HEAD..${w.branch ?? w.label}`).catch(() => "0"), git(w.path, "status", "--porcelain").catch(() => "")]);
    const lastReply = clip([...(last?.messages ?? [])].reverse().find((m) => m.role === "assistant")?.text ?? "", 4000);
    const link = last ? chatLink(last.title, last.id) : null;
    const previews = await previewsOf(chats.map((c) => c.id));
    return { branch: w.label, worktree: w.path, chat: last?.title ?? "", link, previews, state, lastReply, commitsAhead: Number(ahead.trim()) || 0, uncommitted: status.split("\n").filter(Boolean).length };
  };
  return { branches, chatsIn, list: async () => Promise.all((await branches()).map(info)) };
}
type Branch = Awaited<ReturnType<ReturnType<typeof branchesOf>["list"]>>[number];

/**
 * A branch's agent's report (docs/design.md, A task): each turn of its that its Swarm Manager began (start_branch,
 * message_branch) ends with a message in the manager's chat from the app, not the user, "[agent report] Add the page
 * finished", then the branch as list_branches has it, which starts a turn of the manager's. One that ends while the manager's
 * replying waits for that reply to end, and goes then unless the manager's seen the branch stopped since (list_branches,
 * wait_for_branches); that reply stopped, it waits for the manager's next turn (agent/reports.ts). None for a turn the user
 * began, or stopped; one that leaves subagents working in the background goes on till their reports have been taken in.
 */
type Asked = { manager: string; lead: TaskLead };
const begun = new Map<string, Asked>();
const sawStopped = (branches: Branch[]) => branches.forEach((b) => b.state !== "working" && shown(b.worktree));

const counted = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** A branch's report, as its manager reads it: how its agent's turn ended, then what list_branches says of it, its last reply quoted. */
function reportOf(b: Branch): string {
  return [
    `[agent report] ${b.chat} ${ENDED[b.state]}`,
    "",
    ...(b.link ? [`- Chat: ${b.link}`] : []),
    ...(b.previews.length > 0 ? [`- Previews: ${b.previews.map((p) => p.link).join(", ")}`] : []),
    `- Branch: ${b.branch} (${counted(b.commitsAhead, "commit")} this branch doesn't have, ${counted(b.uncommitted, "uncommitted file")})`,
    ...(b.lastReply ? ["", "Its last reply:", "", b.lastReply.replace(/^/gm, "> ")] : []),
  ].join("\n");
}

/**
 * A chat's reply ended: the reports held for it as it replied (agent/reports.ts: its branches' agents', its subagents'), then,
 * a branch's agent's in a turn its manager began, its own. Those first: one that starts its next turn has it go on.
 */
export async function branchTurnEnded(threadId: string, outcome: ReplyOutcome): Promise<void> {
  // When it ended: what list_branches shows of it from now on is what the report says.
  const at = Date.now();
  await reportsHeld(threadId, outcome);
  const asked = begun.get(threadId);
  begun.delete(threadId);
  if (asked && outcome !== "stopped") await reportTurn(threadId, asked, at);
}

/**
 * The user stopped one of a chat's background agents or commands (Running's Stop): a branch's agent whose turn waited only on
 * that is done now, though no turn of its ends, so its report goes as its turn's end would send it.
 */
export async function branchWorkStopped(threadId: string): Promise<void> {
  const asked = begun.get(threadId);
  if (!asked || replyingThreads().includes(threadId)) return;
  begun.delete(threadId);
  await reportTurn(threadId, asked, Date.now());
}

/** A turn of a branch's agent's that its manager began ended (`at`): its report, unless it goes on. */
async function reportTurn(threadId: string, asked: Asked, at: number): Promise<void> {
  const agent = await data.store.thread(threadId);
  if (!agent?.worktreePath || agent.archivedAt) return;
  const branch = (await branchesOf(data.store, asked.lead).list()).find((b) => b.worktree === agent.worktreePath);
  if (!branch) return;
  // It goes on (with what was sent it as it ended, or its subagents' reports): its report once it stops.
  if (branch.state === "working") return void begun.set(threadId, asked);
  await report(asked.manager, branch.worktree, at, reportOf(branch));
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

/** A swarm manager's branches (each a worktree of the task's as it was then, uncommitted changes too, an agent of its own working there) and reviewers. */
export function branchTools(ctx: ToolContext, store: Store, lead: TaskLead) {
  const { repo, task } = lead;
  const { branches, chatsIn, list } = branchesOf(store, lead);
  return {
    start_branch: tool({
      description:
        "Start a branch for a part of this task that can go on beside the others: a worktree of this branch as it is now, with your work so far, committed or not (a copy: what you do after isn't in it), and an agent of its own working there on `prompt`. The user sees it as a tab on this task's page (Agent 1, Agent 2…) and can talk to it there. Its agent's report comes to you as it ends its turn ([agent report]). When the branches are done, merge them into this branch. Gives its chat's link: put it in what you tell the user of it, and it opens its chat.",
      inputSchema: z.object({
        title: z.string().describe('What it\'s for, in a few words, e.g. "Add the settings page": its tab\'s name, and its branch\'s'),
        prompt: z.string().describe("Everything its agent needs to do it, a preview to start if there's something to see (start_preview); it can't see this chat"),
      }),
      execute: async ({ title, prompt }) => {
        const worktree = await branchOf(store, repo, task, title);
        const now = Date.now();
        const name = title.replace(/\n[\s\S]*/, "").trim().slice(0, 80);
        const thread: Thread = { id: randomUUID(), projectId: lead.projectId, worktreePath: worktree.path, worktreeLabel: worktree.label, title: name, createdAt: now, updatedAt: now, model: lead.model, mode: (await startsInSpec("agent")) ? "spec" : "legacy", role: "agent", ...(await origin(lead)), messages: [userMessage(prompt, [], now, [])] };
        await store.saveThread(thread);
        track("branch_started");
        emit("state:changed");
        begun.set(thread.id, { manager: ctx.threadId, lead });
        replyTo(thread.id);
        return { branch: worktree.label, worktree: worktree.path, link: chatLink(thread.title, thread.id) };
      },
    }),
    ...reviewerTools(ctx, task, chatsIn),
    list_branches: tool({
      description:
        "This task's branches: for each, whether its agent is working, waiting on the user, done, or failed (message it to try again); its last reply; the commits it has that this branch doesn't; its uncommitted files; and its chat's link and its previews' (start_preview's), for what you tell the user of it.",
      inputSchema: z.object({}),
      execute: async () => {
        const all = await list();
        sawStopped(all);
        return { branches: all };
      },
    }),
    wait_for_branches: tool({
      description: "Wait until this task's branches' agents stop working (done, waiting on the user, or failed), then list the branches as list_branches does. Only when you can't go on without them: each one's report comes to you anyway as it ends its turn.",
      inputSchema: z.object({
        branches: z.array(z.string()).optional().describe("Only these; by default, all of them"),
        timeout_seconds: z.number().int().min(10).max(1800).optional().describe("How long to wait at most (default 600)"),
      }),
      execute: async ({ branches: only, timeout_seconds = 600 }, { abortSignal }) => {
        const end = Date.now() + timeout_seconds * 1000;
        for (;;) {
          const all = await list();
          const working = (only?.length ? all.filter((b) => only.includes(b.branch)) : all).some((b) => b.state === "working");
          if (!working || Date.now() >= end) {
            sawStopped(all);
            return { timedOut: working, branches: all };
          }
          await delay(2000, undefined, { signal: abortSignal ?? ctx.signal }).catch(() => {
            throw new Error("Stopped.");
          });
        }
      },
    }),
    message_branch: tool({
      description: "Message a branch's agent, as the user would in its tab: to steer it, ask more of it, or have it try again; its report comes to you as it ends its turn. Not while it's working or waiting on the user.",
      inputSchema: z.object({ branch: z.string(), message: z.string() }),
      execute: async ({ branch, message }) => {
        const worktree = (await branches()).find((w) => w.label === branch || w.branch === branch || w.path === branch);
        if (!worktree) throw new Error(`This task has no branch ${branch}.`);
        const chat = (await chatsIn(worktree.path)).at(0);
        if (!chat) throw new Error(`${branch} has no chat to message.`);
        if (replyingThreads().includes(chat.id)) throw new Error(`${branch}'s agent is still working: wait for it, then message it.`);
        const now = Date.now();
        await store.saveThread({ ...chat, updatedAt: now, messages: [...chat.messages, userMessage(message, [], now, chat.messages)] });
        emit("state:changed");
        begun.set(chat.id, { manager: ctx.threadId, lead });
        replyTo(chat.id);
        return { sent: true };
      },
    }),
  };
}

/** The task's reviewer agents: adding one, following them, having them review, and talking to them. */
function reviewerTools(ctx: ToolContext, task: string, chatsIn: (worktree: string) => Promise<Thread[]>) {
  return {
    start_reviewer: tool({
      description:
        "Add a reviewer agent to this task: it only reads, and in the task's Review (a round of all its reviewers, taken by the app once your turn's over, or by the user's click, as the green button's mode says; with `when` pr, only once the task's pull request is open) it reviews the task's work against `instructions`, what it checks; what it fails comes back to you as a message. The user sees it as a tab with a magnifier, where they can change when it runs, where and on which model, teach it in its chat, and save it to the project (every task's there, what they taught it kept as its memories). Gives its chat's link.",
      inputSchema: z.object({
        instructions: z.string().describe('What it checks, e.g. "Check that each new page has a test, and nothing logs a secret"'),
        when: z.enum(["done", "pr"]).optional().describe("When it reviews, as the user sees it: After agents finish (done, the default: every Review round), or After a PR opens (pr: only the rounds once the task's pull request is open)"),
      }),
      execute: async ({ instructions, when }) => {
        const manager = (await chatsIn(task)).find((t) => !t.role);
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
        "Have this task's reviewers review the work now, as often as you like (not only in its Review's rounds): its own reviewer agents that run here, each given the changes since the task's base branch, and its project's reviewers (its settings' Reviewers), each given this branch's newest commit (they review nothing unasked); you get each one's verdict once it's given (passed, or failed with what it found).",
      inputSchema: z.object({
        reviewers: z.array(z.string()).optional().describe("Only these, by name (Reviewer 1…); by default, all that run here"),
        timeout_seconds: z.number().int().min(30).max(1800).optional().describe("How long to wait at most (default 900)"),
      }),
      execute: async ({ reviewers, timeout_seconds = 900 }, { abortSignal }) => ({ verdicts: await reviewTask(task, reviewers, abortSignal ?? ctx.signal, timeout_seconds * 1000) }),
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
