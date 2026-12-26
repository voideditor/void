import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { changedSettings, kindOf, newSettings, putSettings, type SettingsChange } from "../shared/chatSettings";
import { boardGroupOf, moveTo } from "../shared/kanban";
import { chatTitle, givenOf, namesOf, userMessage } from "../shared/newChat";
import { isAgent, lookup, sessionAt, sessionIdOf, subtreeOf } from "../shared/sessions";
import { ownsSession, isAside, NO_PROJECT, type CreateThreadInput, type Message, type Recurring, type Thread, type Worktree } from "../shared/types";
import { branchOf } from "./agent/agentTools";
import { incomingSaved } from "./agent/incoming";
import { aiSettings, replyTo } from "./ai";
import { nameByModel, nameTab, NEW_TAB } from "./chatNames";
import { track, trackStatusChange } from "./analytics";
import { nameBotByModel, nameNewBot } from "./botNames";
import { keepLatest } from "./chatSettings";
import { changeBot, findBot } from "./bots";
import { setRanks } from "./cloud";
import { noteTeamSend } from "./teamSync";
import { store } from "./data";
import { hasCommit, worktreesOf } from "./git";
import type { Handlers } from "./ipc";
import { oneAtATime, sharePending } from "./layout";
import { messageInput } from "./messages";
import { currentSender, origin } from "./origin";
import { noProject } from "./projects";
import * as recurring from "./recurring";
import { going } from "./replies";
import { sendNowAtOnce, sendNowSoon } from "./queues";
import * as repoReviewers from "./repoReviewers";
import { allowWaiting, questionsAtSend } from "./requests";
import { archiveChat, deleteChat, deleteSession, sessionDeletion } from "./sessionLife";
import { liveProject, loadState, oneLine, say, stateChanged, stated, statedIfThere, steered } from "./state";
import { acceptTeammate, appendSteers, type TeammateMessage } from "./steering";
import { isThreadId, type StoredProject } from "./store";
import { goOnPastMerge, newWorktree } from "./taskLife";

/**
 * Use the selected worktree or create one when the project has a folder. One selected in a repository (a board's box's pick),
 * the session working there (shared/sessions.ts sessionAt), whose tab a chat made there is: none, it's a session of its own.
 */
async function worktreeFor(project: StoredProject | null, { worktreePath, baseBranch }: CreateThreadInput, name: string, chatId: string) {
  if (baseBranch !== undefined && (worktreePath !== null || !project?.path)) throw new Error("Only a new worktree in a Git repository can start from a branch.");
  if (worktreePath === null) return { worktree: project?.path ? await newWorktree(project.path, name, baseBranch, chatId) : null, joins: null };
  const listed = project?.path ? await worktreesOf(project.path) : null;
  const worktree = listed?.worktrees.find((w) => w.path === worktreePath);
  if (!worktree) throw new Error("Worktree not found.");
  return { worktree, joins: listed?.git ? sessionAt(await store.threads(), worktree.path) : null };
}

const placeOf = (worktree: Worktree | null) => ({ worktreePath: worktree?.path ?? null, worktreeLabel: worktree?.label ?? "" });

/** A new chat's ID (or its message's): the one the page gave it (it shows the chat at once, as it's made), else a new one. */
function newId(given: string | undefined, of = "chat"): string {
  if (given === undefined) return randomUUID();
  if (!isThreadId(given)) throw new Error(`That’s not a ${of}’s ID.`);
  return given;
}

/** A new chat saved (in a project with a folder, a task in a new worktree, made first), with what it was made of. */
async function saveChat(id: string, input: CreateThreadInput, automatic: boolean) {
  const { text, files } = messageInput(input.text, input.files);
  const messageId = newId(input.messageId, "message");
  const names = namesOf(input, text, files);
  const who = await origin();
  // None picked: No project's, as any project's (made, or back, if it isn't there).
  const projectId = input.projectId ?? (await noProject());
  const project = await liveProject(projectId);
  const fresh = input.worktreePath === null;
  const source = automatic ? { app: true as const } : who.creator && { sender: who.creator };
  const { worktree, joins } = await worktreeFor(project, input, names.branch, id);
  // A bot's session has its bot's name, which may have come as its worktree was made (botHandlers.ts nameBot).
  const bot = input.botId ? await findBot(input.botId) : undefined;
  const now = Date.now();
  const first = userMessage({ id: messageId, typed: text, files, createdAt: now, ...source });
  const thread: Thread = {
    id,
    projectId,
    ...placeOf(worktree),
    ...(joins && { parentId: joins }),
    title: bot?.name ?? names.title,
    createdAt: now,
    updatedAt: now,
    // Its settings: the task box's, as sent; else the latest a task's chats start with (shared/chatSettings.ts).
    ...(input.autoApprove === undefined && newSettings(await aiSettings(), "main")),
    ...givenOf(input, project !== null),
    ...who,
    // By the ID the page shows it by, so it's the message it edits (UserBubble).
    messages: [{ ...first, ...(names.given !== "" && { title: names.given }) }],
  };
  if (!automatic) noteTeamSend(thread, first);
  await store.saveThread(thread);
  return { thread, worktree, given: names.given, text, files, fresh };
}

/** Whether a new chat's named by the model: a new task's with no name given and words to name it by, not a bot's session (its bot's name). */
const namedByModel = (input: CreateThreadInput, made: { fresh: boolean; given: string; text: string }) => made.fresh && made.given === "" && !!made.text && !input.botId;

/** Save a new chat and return its ID. The caller starts its first reply. */
export async function createThread(input: CreateThreadInput, repeat?: { automatic: boolean; hasCustomTitle: boolean }): Promise<string> {
  const saving = saveChat(newId(input.id), input, repeat?.automatic ?? false);
  // Till it's saved, what's asked of it waits: the page shows it at once, and may ask.
  if (input.id !== undefined) store.makes(input.id, saving);
  const { thread, worktree, given, text, files, fresh } = await saving;
  // A new task with no name given: its first line's till the model names it, unless it's renamed meanwhile; its new
  // worktree's branch too, unless it was given a name of its own.
  const branch = worktree?.isMain === false && !input.worktreeName?.trim() ? worktree : null;
  if (namedByModel(input, { fresh, given, text })) void nameByModel(thread.id, thread.title, text, branch);
  track("chat_created", { new_worktree: fresh && worktree?.isMain === false, with_files: files.length > 0, has_custom_title: repeat?.hasCustomTitle ?? (given !== "") });
  return thread.id;
}

/** A recurring task, due: its task asked its words again, as the user would; with none (the first time, or it's gone), made. */
export async function makeRecurring(r: Recurring, hasCustomTitle = false): Promise<void> {
  const [task] = (await store.threads()).filter((t) => t.recurringId === r.id && !t.archivedAt).sort((a, b) => b.createdAt - a.createdAt);
  // Asked again, where its Status put it (Repeats, or Done, Backlog or Todo meanwhile): nothing moves it (the user's call, Dec 18).
  if (task) return say(task.id, r.text);
  // Only the first ask (nextAt 0) is a person's message; later ones are the app's.
  const input = { projectId: r.projectId, worktreePath: null, text: r.text, title: r.title, visibility: r.visibility, recurringId: r.id, ...(r.priority && { priority: r.priority }), ...(r.status && { status: r.status }) };
  const threadId = await createThread(input, { automatic: r.nextAt !== 0, hasCustomTitle });
  replyTo(threadId);
  stateChanged();
}

/** Prepare the local chat without waiting for a team sync or a network connection. */
async function prepare([threadId, value, attached, options]: Parameters<Handlers["sendMessage"]>) {
  const { text, files } = messageInput(value, attached);
  const id = newId(options?.id, "message");
  const questions = questionsAtSend(threadId);
  const [thread, sender] = await Promise.all([store.need(threadId), currentSender()]);
  if (thread.unassigned) await start(threadId);
  if (options?.pastMerge) await goOnPastMerge(threadId);
  return { threadId, text, files, id, sender, questions };
}

/**
 * A message of its own, never joined to the prompt or the one before it, waiting in its queue (the user's call, Dec 23): send-now
 * (Enter) goes 10 s after the newest of it came, into the reply going (queues.ts flushNow); `later` (⌘↩) once the turn's ended.
 * An agent waiting on the user's answer (`asked`) has its question put away by Enter's, so it goes at once, taken in with what
 * the question then says (the user wrote instead, their message next: agent/user.ts); one for later leaves the question up, the
 * turn's end waiting on it. As a reply the user
 * stopped ends, Enter's goes at once, its turn's next: nothing's left to wait for (the user's call, Dec 23: "stops and their
 * subsequent behavior should appear to happen instantly"). An edit's or reset's stop takes the user's own back to the box
 * (edits.ts), so one sent meanwhile waits for it.
 */
async function queued(threadId: string, { text, files, source, later, asked }: { text: string; files: FileUIPart[]; source: Pick<Message, "id" | "sender">; later: boolean; asked: boolean }) {
  const ending = going(threadId);
  const editing = !!ending?.stopped && ending.keepSteers;
  const atOnce = !later && (asked || (!!ending?.stopped && !editing));
  await steered(threadId, text, files, { ...source, queue: later ? "later" : "now", ...(atOnce && { sending: true as const }) });
  if (!later && !editing) await (atOnce ? sendNowAtOnce(threadId) : sendNowSoon(threadId));
}

/** The page starts an idle chat's reply. If a steer misses the end of a reply, start the next one here. */
async function send(args: Parameters<Handlers["sendMessage"]>, steer: boolean) {
  const { threadId, text, files, id, sender, questions } = await prepare(args);
  const source = { id, ...(sender && { sender }) };
  const later = steer && args[3]?.queue === "later";
  if (steer) await queued(threadId, { text, files, source, later, asked: questions.asked });
  else {
    const naming = await store.update(threadId, (thread) => {
      appendSteers(thread);
      // The chat's gone on from its last reset: Undo reset's gone (main/edits.ts).
      delete thread.reset;
      thread.updatedAt = Date.now();
      // A new tab's first message names it, as a session's does: its first line at once, the model's name after (nameTab).
      const named = isAgent(thread) && thread.title === NEW_TAB && text.trim() !== "";
      if (named) thread.title = chatTitle("", text);
      const message = userMessage({ ...source, typed: text, files, createdAt: thread.updatedAt });
      thread.messages.push(message);
      noteTeamSend(thread, message);
      return named;
    });
    // A reply may have started after the page chose the idle-chat path. Its cursor skips inputs already in the prompt.
    going(threadId)?.onQueued?.();
    if (naming) void nameTab(threadId, text);
  }
  if (!later) questions.skip();
  track("message_sent", { kind: "message", with_files: files.length > 0 });
  return loadState();
}

/** Called by the host's inbox only, never by the renderer. Check and append in a single serialized write. */
export async function deliverTeammateMessage({ threadId, ...incoming }: TeammateMessage & { threadId: string }): Promise<void> {
  const result = await store.update(threadId, (thread) => acceptTeammate(thread, incoming, going(threadId)));
  if (result !== "duplicate") incomingSaved(threadId, result);
}

const change = (threadId: string, edit: (thread: Thread) => void) => stated(store.update(threadId, edit));

/** Agents made one at a time: each numbered after those before it, and no two branches made in a repository at once. */
const makingAgents = oneAtATime();

type Place = Pick<Thread, "worktreePath" | "worktreeLabel">;

/**
 * Where a new agent works: on a branch of its own off where the chat it's under works, as it is then (branchOf), so no two
 * tabs share a worktree; in a repository with no commit to branch from yet, or a folder that isn't a repository's, where that
 * chat works. Whose tab it is is its link (`parentId`), wherever it works.
 */
async function agentPlace(projectId: string | null, task: { worktreePath: string; worktreeLabel: string }, title: string): Promise<Place> {
  const repo = (await liveProject(projectId))?.path;
  if (repo && (await hasCommit(repo))) return placeOf(await branchOf(store, repo, task.worktreePath, title));
  return { worktreePath: task.worktreePath, worktreeLabel: task.worktreeLabel };
}

/**
 * A new agent saved, as `id`, under `under` (the + of the tab bar it's on: that bar's own chat's, a session's own or an agent
 * alike; a side chat's, its session's): a plain chat with the latest settings a task's chats start with, named `title` (New
 * session till its first message names it: nameTab), reporting to it (`parentId`), on a branch of its own named after it
 * (agentPlace); under one with no worktree yet (a backlog one's), in none till it has one (startThread).
 */
export function saveAgent(id: string, under: string, title = NEW_TAB): Promise<void> {
  return makingAgents(async () => {
    const threads = await store.threads();
    const byId = lookup(threads);
    const asked = byId(under);
    const over = asked && (isAside(asked) ? byId(sessionIdOf(asked, byId)) : asked);
    if (!over || over.archivedAt) throw new Error("Session not found.");
    const { projectId, worktreePath, worktreeLabel } = over;
    const now = Date.now();
    const place = worktreePath === null ? { worktreePath, worktreeLabel } : await agentPlace(projectId, { worktreePath, worktreeLabel }, title);
    const thread: Thread = { id, projectId, ...place, title, createdAt: now, updatedAt: now, ...newSettings(await aiSettings(), "main"), parentId: over.id, ...(await origin(over)), messages: [] };
    await store.saveThread(thread);
  });
}

/** The agents under a chat (any depth) made while it had no worktree (a backlog one's): working in none. */
const tabsWaiting = async (threadId: string) => {
  const threads = await store.threads();
  return subtreeOf(threads, threadId).filter((t) => t.worktreePath === null);
};

/** Side chats made one at a time, each numbered after those before it. */
const makingSideChats = oneAtATime();

/**
 * A side chat saved, as `id` (docs/design.md, A side chat): a plain chat in the column beside `beside`, in its worktree, with
 * the latest settings a side chat starts with (shared/chatSettings.ts), Side Chat N among its side chats.
 */
function saveSideChat(id: string, beside: string): Promise<void> {
  return makingSideChats(async () => {
    const chat = await store.need(beside);
    if (chat.worktreePath === null || chat.archivedAt || isAside(chat)) throw new Error("A side chat goes beside a chat with a worktree.");
    const { projectId, worktreePath, worktreeLabel } = chat;
    const others = (await store.threads()).filter((t) => t.sideOf === beside && !t.archivedAt);
    const now = Date.now();
    const thread: Thread = { id, projectId, worktreePath, worktreeLabel, title: `Side Chat ${others.length + 1}`, createdAt: now, updatedAt: now, ...newSettings(await aiSettings(), "side"), role: "side", sideOf: beside, ...(await origin(chat)), messages: [] };
    await store.saveThread(thread);
  });
}

/**
 * A backlog task, started (a message sent to it, or its Status moved to In progress): in a worktree of its own (in a
 * repository), a task as any. Sent to, it stays where its Status put it (Backlog or Todo, shelved there at work, or Done or
 * Canceled; the user's call, Dec 18: "running it doesnt automatically bring it to in progress"); its Status moved to In
 * progress (`to`), in progress. One started already: only moved, if it's to be.
 */
async function start(threadId: string, to?: "in_progress") {
  const thread = await store.need(threadId);
  if (!thread.unassigned) return to ? change(threadId, (t) => moveTo(t, to, Date.now())) : loadState();
  const project = await liveProject(thread.projectId);
  const first = thread.messages.find((m) => m.role === "user");
  const worktree = project?.path ? await newWorktree(project.path, thread.title) : null;
  const now = Date.now();
  await store.update(threadId, (t) => {
    Object.assign(t, placeOf(worktree), { updatedAt: now, startedAt: now });
    delete t.unassigned;
    if (first) noteTeamSend(t, first);
    if (to) moveTo(t, to, now);
    else if (!t.doneAt && !t.canceledAt) t.shelved = true;
  });
  // Its tabs, made while it waited, go with it, still its: each on a branch of its own off its worktree, as its + makes them now.
  await makingAgents(async () => {
    for (const agent of await tabsWaiting(threadId)) {
      // A branch that can't be made: the task's worktree, as Start's made, its agent no less there.
      const place: Place = worktree ? await agentPlace(thread.projectId, { worktreePath: worktree.path, worktreeLabel: worktree.label }, agent.title).catch(() => placeOf(worktree)) : placeOf(null);
      await store.update(agent.id, (t) => void Object.assign(t, place));
    }
  });
  // A backlog draft stays off the model until the user starts the task.
  const words = first?.text;
  if (words && !first.title && thread.title === chatTitle("", words)) void nameByModel(threadId, thread.title, words, worktree?.isMain === false ? worktree : null);
  replyTo(threadId);
  return loadState();
}

export const threadHandlers = {
  createThread: async (input) => {
    const threadId = await createThread(input);
    return { state: await loadState(), threadId };
  },
  chatOrigin: async () => {
    const { creator, deviceId } = await origin();
    return { ...(creator && { creator }), ...(deviceId && { deviceId }) };
  },
  startThread: (threadId) => start(threadId),
  // A tab bar's +, any chat's: a plain chat under it, with the latest settings, on a branch of its own (the page shows it at once).
  createAgent: async (under, given) => {
    const id = newId(given);
    const saving = saveAgent(id, under);
    // Till it's saved, what's asked of it waits: the page shows it at once, and may ask.
    store.makes(id, saving);
    await saving;
    return { state: await loadState(), threadId: id };
  },
  // New side chat, in the column beside the chat `beside` (the page shows it at once): a plain chat in its worktree.
  createSideChat: async (beside, given) => {
    const id = newId(given);
    const saving = saveSideChat(id, beside);
    store.makes(id, saving);
    await saving;
    return { state: await loadState(), threadId: id };
  },
  // Sending another message preserves the saved task status.
  sendMessage: (...args) => send(args, false),
  sendSteer: (...args) => send(args, true),
  // This computer's chats keep theirs; the shared ones' (and the team's others') go to the cloud too.
  setTaskRanks: async (ranks) => {
    const here = new Set((await store.threads()).map((t) => t.id));
    for (const { id, rank } of ranks) if (here.has(id)) await store.update(id, (thread) => void (thread.rank = rank));
    await setRanks(ranks);
    // One drop can assign ranks to the whole list.
    if (ranks.length > 0) track("board_task_reordered");
    return loadState();
  },
  setThreadVisibility: (threadId, visibility) => change(threadId, (thread) => void (thread.visibility = visibility)),
  setPriority: (threadId, priority) => change(threadId, (thread) => (priority ? void (thread.priority = priority) : delete thread.priority)),
  // Its Status, any to any: one not started moved to In progress is started besides, as a message sent to it starts it.
  setStatus: async (threadId, status) => {
    const thread = await store.need(threadId);
    // As in the picker, Repeats is In progress. Read it before starting an unassigned task clears its Backlog flag.
    const from = boardGroupOf(thread.unassigned ? "unassigned" : "ready", thread);
    const state = status === "in_progress" && thread.unassigned
      ? await start(threadId, status)
      : await change(threadId, (t) => moveTo(t, status, Date.now()));
    trackStatusChange("board", from, status);
    return state;
  },
  // The chat shown, marked seen as it's shown, which may be as it's deleted: one gone meanwhile has nothing to mark.
  setSeen: (threadId, upTo) =>
    statedIfThere(threadId, store.update(threadId, (thread) => {
      thread.seenAt = Date.now();
      if (upTo) thread.seenUpTo = { message: String(upTo.message), parts: Number(upTo.parts) || 0 };
    })),
  setUnseen: (threadIds) =>
    stated(
      Promise.all(
        threadIds.map((id) =>
          store.update(id, (thread) => {
            delete thread.seenAt;
          }),
        ),
      ),
    ),
  renameThread: async (threadId, value) => {
    const title = oneLine(value);
    const sender = await currentSender();
    const { botId } = await store.need(threadId);
    if (botId) await changeBot(botId, { name: title });
    return change(threadId, (thread) => {
      if (!ownsSession(thread, sender?.id)) throw new Error("Only the owner can rename this session.");
      thread.title = title;
    });
  },
  // A chat's own settings: changed for it alone, and they're its kind's latest, which a new one starts with. Full access
  // picked, what it was waiting to be allowed is.
  setChatSettings: async (threadId, asked: SettingsChange) => {
    const thread = await store.need(threadId);
    const next = changedSettings(thread, await aiSettings(), asked);
    const state = await change(threadId, (t) => putSettings(t, next));
    // A bot's session's are its bot's: the next it's made with, and no other session's.
    if (thread.botId) await changeBot(thread.botId, next);
    else await keepLatest(kindOf(thread), next.model ?? "", asked);
    if (asked.autoApprove) allowWaiting(threadId);
    return state;
  },
  // A chat archived, or back (sessionLife.ts): a session's own, its tabs too, and their side chats and background agents, the
  // folders no open chat works in then with them; back, those archived with it (not one closed before), its folders first.
  archiveThread: (threadId, archived) => stated(archiveChat(threadId, archived)),
  // A chat deleted (a closed one's Delete): a session's own, its tabs too, and what goes with each; a folder of theirs
  // the app made off another, too, if it's left with nothing of its own (sessionLife.ts deleteChat).
  deleteThread: sharePending(async (threadId: string) => {
    if (!isThreadId(threadId)) throw new Error("Chat not found.");
    if (!(await store.thread(threadId))) return loadState(); // A repeat, or already removed with its worktree.
    return stated(deleteChat(threadId));
  }),
  // A session deleted from its row (Delete…), asked first: its chats, and every folder of theirs no other chat works in.
  sessionDeletion: (threadId) => sessionDeletion(threadId),
  deleteSession: sharePending(async (threadId: string) => {
    if (!isThreadId(threadId)) throw new Error("Chat not found.");
    if (!(await store.thread(threadId))) return loadState();
    return stated(deleteSession(threadId));
  }),
  // Made, its task made too: which it is, so it opens as any task does.
  addRecurring: async (input) => {
    const id = await recurring.add(input);
    return { state: await loadState(), threadId: (await store.threads()).find((t) => t.recurringId === id)?.id ?? null };
  },
  deleteRecurring: (id) => stated(recurring.remove(id)),
  setRecurringSchedule: (id, schedule) => stated(recurring.setSchedule(id, schedule)),
  // Any task made to repeat: what it was asked (its first message, its number off), again at its schedule's next time; one
  // repeating already (its recurring task still there), its schedule changed.
  repeatTask: async (threadId, schedule) => {
    const thread = await store.need(threadId);
    const known = thread.recurringId && (await recurring.list()).find((r) => r.id === thread.recurringId);
    if (known) return stated(recurring.setSchedule(known.id, schedule));
    const first = thread.messages.find((m) => m.role === "user")?.text.replace(/^\[(?:text )?\d+\] ?/, "").trim();
    const id = await recurring.repeat({
      projectId: thread.projectId ?? NO_PROJECT,
      title: thread.title,
      text: first || thread.title,
      ...schedule,
      visibility: thread.visibility ?? "shared",
      ...(thread.priority && { priority: thread.priority }),
    });
    return change(threadId, (t) => {
      t.recurringId = id;
    });
  },
  // One that runs here, whatever it's asked to run as: the cloud's off for now.
  addRepoReviewer: async ({ projectId, name, instructions, model, effort, fast, priority }) => {
    // Nothing written yet, it has a name (New PR review): its instructions are written on its page, or by the session that builds it.
    if (!name.trim() && !instructions.trim()) throw new Error("A PR review needs a name, or what it checks.");
    // The model a new session starts with, and that model's effort and fast mode, its reviews' (none: its session's).
    const [bot] = await repoReviewers.add({ projectId, name, instructions: instructions.trim(), ...(model && { model, ...(effort && { effort }), ...(fast && { fast: true as const }) }), ...(priority && { priority }) });
    // No name given: its first line's till the model names it, as a session's is (the user's call, Dec 18), unless it's
    // renamed meanwhile.
    if (bot && !name.trim()) void nameBotByModel(bot.id, bot.name, bot.instructions);
    return loadState();
  },
  setRepoReviewerInstructions: (id, instructions) => stated(repoReviewers.setInstructions(id, instructions.trim())),
  nameRepoReviewer: (id) => void nameNewBot(id),
  deleteRepoReviewer: (id) => stated(repoReviewers.remove(id)),
  renameRepoReviewer: (id, name) => stated(repoReviewers.rename(id, name)),
  setRepoReviewerPriority: (id, priority) => stated(repoReviewers.setPriority(id, priority)),
  setRepoReviewerSettings: (id, settings) => stated(repoReviewers.setSettings(id, settings)),
  setRepoReviewerMergeInto: (id, branch) => stated(repoReviewers.setMergeInto(id, branch)),
} satisfies Partial<Handlers>;
