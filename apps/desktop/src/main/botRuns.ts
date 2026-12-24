import { isNewBot, NEXT_RUN, runName, sessionOf, settingsOf, type Bot } from "../shared/bots";
import { compactionShown } from "../shared/compacting";
import type { Message, Thread } from "../shared/types";
import { replyTo } from "./ai";
import { findBot } from "./bots";
import { store } from "./data";
import { slowGit } from "./git";
import { going } from "./replies";
import { liveProject, stateChanged, steered } from "./state";
import { branchFor, fetchMergeBranch, worktreeChanged } from "./status";
import { createThread } from "./threads";

/**
 * A bot's run (docs/design.md, A bot): a schedule due, or Run now. Its first starts its session, its instructions the first
 * message, as any session's is; each one after adds to that same session, as soon as what it's on is done.
 */
export async function runBot(bot: Bot): Promise<void> {
  const own = sessionOf(await store.threads(), bot.id);
  if (own) await sendTo(own.id, bot.instructions);
  // With nothing written for it yet, there's nothing to start it with.
  else if (bot.instructions) await startSession(bot);
  stateChanged();
}

/**
 * A bot's session: with the bot's own settings, in a new worktree off the project's default branch, whatever its checkout is
 * on, its branch named after it (with no name yet, after its first message, as any session's is). Kept on this computer: the
 * team's cloud has no bots yet, so a teammate would see it as its maker's.
 */
async function startSession(bot: Bot): Promise<void> {
  const project = await liveProject(bot.projectId);
  const baseBranch = project?.path ? await branchFor(project.path, project.mergeInto) : null;
  const place = { projectId: bot.projectId, worktreePath: null, ...(!isNewBot(bot.name) && { worktreeName: bot.name }), ...(baseBranch && { baseBranch }) };
  replyTo(await createThread({ ...place, text: bot.instructions, ...settingsOf(bot), botId: bot.id, visibility: "private" }));
}

/** A run in the session it has. One it hasn't got to yet is enough: waiting on you all night, an hourly bot isn't told nine times over. */
async function sendTo(threadId: string, instructions: string): Promise<void> {
  const chat = await store.need(threadId);
  // Only a run has a title over it among what the app sends (its time).
  if (chat.steers?.some((s) => s.app && s.title)) return;
  if (!going(threadId)) await catchUp(chat).catch((err: unknown) => console.error("A bot's worktree couldn't be brought up to date:", err));
  await steered(threadId, runText(chat, instructions), [], { app: true, title: runName(Date.now()), queue: "later" });
}

/**
 * What a run says: that it's time. A session goes on for months, though, and a compacted chat (Void's own, or its agent's:
 * shared/compacting.ts) has only a summary left of what came before: compacted since its first message was last said, or reset
 * past it, the run says that again, whole.
 */
function runText({ messages }: Thread, instructions: string): string {
  const first = messages[0]?.text || instructions;
  const last = (is: (m: Message) => boolean) => messages.map(is).lastIndexOf(true);
  const said = last((m) => m.role === "user" && m.text === first);
  const compacted = last((m) => !!m.parts?.some((p) => p.type === "data-compaction" && compactionShown("data" in p ? p.data : null) === "compacted"));
  return said > compacted ? NEXT_RUN : first;
}

/**
 * Its worktree brought up to the project's default branch, while it has nothing of its own there: one session goes on for
 * months, and what it looks at is the code as it is now. With commits of its own, or changes in the way, it's left as it is.
 */
async function catchUp({ projectId, worktreePath }: Thread): Promise<void> {
  const project = await liveProject(projectId);
  if (!project?.path || !worktreePath || worktreePath === project.path) return;
  const base = await branchFor(project.path, project.mergeInto);
  if (!base) return;
  const { path } = project;
  const tip = await fetchMergeBranch(path, base, "refresh").catch(() => fetchMergeBranch(path, base, "new-task"));
  await slowGit(worktreePath, "merge", "--ff-only", "--quiet", tip);
  worktreeChanged(worktreePath);
}

/** A bot renamed (on the board, its page, or by the model): its session has its name. */
export async function matchSession(botId: string): Promise<void> {
  const bot = await findBot(botId);
  const own = bot && sessionOf(await store.threads(), bot.id);
  if (!own || own.title === bot.name) return;
  await store.update(own.id, (t) => {
    t.title = bot.name;
  });
}
