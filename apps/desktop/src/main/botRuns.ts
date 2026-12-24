import { runName, SCHEDULED, sessionOf, settingsOf, type Bot, type BotChange } from "../shared/bots";
import { putSettings } from "../shared/chatSettings";
import type { Message, Thread } from "../shared/types";
import { replyTo } from "./ai";
import { findBot } from "./bots";
import { store } from "./data";
import { slowGit } from "./git";
import { going } from "./replies";
import { allowWaiting } from "./requests";
import { liveProject, stateChanged, steered } from "./state";
import { branchFor, fetchMergeBranch, worktreeChanged } from "./status";
import { createThread } from "./threads";

/** What's sent for a run: its message, and when it ran, atop it. */
type Said = Pick<Message, "text"> & { title: string };

/**
 * A bot's run (docs/design.md, A bot): a schedule due (`trigger`), or Run now, as its first schedule's. Its message goes to the
 * bot's one session, made for the first; as soon as what it's on is done.
 */
export async function runBot(bot: Bot, trigger = bot.triggers[0]): Promise<void> {
  const said = { title: runName(Date.now()), text: trigger?.message.trim() || SCHEDULED };
  const own = sessionOf(await store.threads(), bot.id);
  if (own) await sendTo(own.id, said);
  else await startSession(bot, said);
  stateChanged();
}

/**
 * A bot's session, made with its first run: with the bot's own settings, in a new worktree off the project's default branch,
 * whatever its checkout is on. Kept on this computer: the team's cloud has no bots yet, so a teammate would see it as its maker's.
 */
async function startSession(bot: Bot, said: Said): Promise<void> {
  const project = await liveProject(bot.projectId);
  const baseBranch = project?.path ? await branchFor(project.path, project.mergeInto) : null;
  const place = { projectId: bot.projectId, worktreePath: null, worktreeName: bot.name, ...(baseBranch && { baseBranch }) };
  replyTo(await createThread({ ...place, ...said, ...settingsOf(bot), botId: bot.id, visibility: "private" }, true));
}

/** A run in the session it has. One it hasn't got to yet is enough: waiting on you all night, an hourly bot isn't asked the same nine times over. */
async function sendTo(threadId: string, { title, text }: Said): Promise<void> {
  const chat = await store.need(threadId);
  if (chat.steers?.some((s) => s.app && s.text === text)) return;
  if (!going(threadId)) await catchUp(chat).catch((err: unknown) => console.error("A bot's worktree couldn't be brought up to date:", err));
  await steered(threadId, text, [], { app: true, title, queue: "later" });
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

/** A bot changed on its card or its page: its session named as it is now, and on the model and Permissions picked for it. */
export async function matchSession(botId: string, { model, autoApprove }: BotChange = {}): Promise<void> {
  const bot = await findBot(botId);
  const own = bot && sessionOf(await store.threads(), bot.id);
  if (!own) return;
  const picked = model !== undefined || autoApprove !== undefined;
  if (!picked && own.title === bot.name) return;
  await store.update(own.id, (t) => {
    t.title = bot.name;
    if (picked) putSettings(t, settingsOf(bot));
  });
  // Full access picked: what it was waiting to be allowed is, as in its chat (threads.ts setChatSettings).
  if (autoApprove) allowWaiting(own.id);
}
