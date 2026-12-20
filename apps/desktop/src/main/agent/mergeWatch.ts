import { randomUUID } from "node:crypto";
import type { Thread } from "../../shared/types";
import { dataFile, store } from "../data";
import { git } from "../git";
import { pullRequestChecks } from "../github";
import { gitPermissions } from "../gitPermissions";
import { isBusy } from "../replies";
import type { TaskLead } from "./context";
import type { report } from "./reports";

export type MergeTarget = { number: number; url: string; base: string; branch: string; head: string };
type Watch = { id: string; threadId: string; userMessage: string; lead: TaskLead; target: MergeTarget; until: number };

const watches = dataFile<Watch[]>("merge-watches.json", () => []);
const DAY = 24 * 60 * 60 * 1000;

/** A new user request supersedes the watch. Other app reports can arrive while the checks run. */
function request(thread: Thread | null): string | undefined {
  if (!thread || thread.role || thread.archivedAt || thread.stopped || thread.steers?.some((s) => !s.app)) return;
  const message = [...thread.messages].reverse().find((m) => m.role === "user" && !m.app);
  if (!message) return;
  // Replacing the Main agent keeps the thread id and can carry over earlier messages.
  return `${thread.conversationId ?? thread.id}:${message.id}`;
}

/** Wait for checks on this exact PR and commit, even across a restart. A chat has at most one watch. */
export async function watchMerge(threadId: string, lead: TaskLead, target: MergeTarget): Promise<void> {
  const userMessage = request(await store.thread(threadId));
  if (!userMessage) return cancelMerge(threadId);
  const next = { id: randomUUID(), threadId, userMessage, lead, target, until: Date.now() + DAY };
  await watches.change((all) => [...all.filter((w) => w.threadId !== threadId), next]);
}

export async function cancelMerge(threadId: string): Promise<void> {
  await watches.change((all) => all.filter((w) => w.threadId !== threadId));
}

/** Only the poll that removes this watch may report. A cancellation or replacement wins over an in-flight check. */
async function take(id: string): Promise<boolean> {
  let found = false;
  await watches.change((all) => {
    found = all.some((w) => w.id === id);
    return all.filter((w) => w.id !== id);
  });
  return found;
}

async function sameTask(thread: Thread, lead: TaskLead): Promise<boolean> {
  if (thread.projectId !== lead.projectId || thread.teamId !== lead.teamId || thread.worktreePath !== lead.task) return false;
  if (await store.worktreeArchived(lead.task)) return false;
  const project = (await store.projects()).find((p) => p.id === lead.projectId && !p.removedAt);
  return project?.path === lead.repo && !Object.hasOwn((await store.layout()).branches, lead.task);
}

async function current({ threadId, userMessage, lead, target, until }: Watch): Promise<boolean> {
  if (Date.now() >= until) return false;
  const thread = await store.thread(threadId);
  if (!thread || request(thread) !== userMessage || !(await sameTask(thread, lead))) return false;
  const permissions = await gitPermissions(lead.projectId, lead.teamId);
  if (!permissions.commits || !permissions.prs) return false;
  const [branch, head] = await Promise.all([
    git(lead.task, "symbolic-ref", "--short", "HEAD").catch(() => ""),
    git(lead.task, "rev-parse", "HEAD").catch(() => ""),
  ]);
  return branch.trim() === target.branch && head.trim() === target.head;
}

async function check(watch: Watch, notify: typeof report): Promise<void> {
  const { id, threadId, lead, target } = watch;
  if (isBusy(threadId) && Date.now() < watch.until) return;
  if (!(await current(watch))) {
    await take(id);
    return;
  }
  const checks = await pullRequestChecks(lead.task, target);
  // Failed checks can be re-run on this same commit. Keep waiting silently until the watch expires.
  if (checks !== "ready" && checks !== "changed") return;
  if (checks === "changed" || !(await current(watch))) {
    await take(id);
    return;
  }
  if (isBusy(threadId) || !(await take(id))) return;
  // The first line is visible in the conversation. Shipping instructions live in the Main agent's prompt.
  await notify(threadId, id, Date.now(), `[agent report] Checks passed for PR #${target.number}\n\nAll checks passed on commit \`${target.head}\`.`);
}

export async function checkMerges(notify: typeof report): Promise<void> {
  const all = await watches.read();
  await Promise.all(all.map((w) => check(w, notify).catch((err: unknown) => console.error("Couldn't check a pull request:", err))));
}

/** Start after chat recovery. Wait for each poll to finish before scheduling the next one. */
export function watchMerges(notify: typeof report): void {
  const poll = async () => {
    await checkMerges(notify).catch((err: unknown) => console.error("Couldn't read pending pull requests:", err));
    setTimeout(() => void poll(), 30_000).unref();
  };
  void poll();
}
