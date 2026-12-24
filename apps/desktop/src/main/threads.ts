import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { changedSettings, inheritedSettings, kindOf, newSettings, putSettings, type SettingsChange } from "../shared/chatSettings";
import { boardGroupOf, moveTo } from "../shared/kanban";
import { chatFamily, chatTitle, givenOf, namesOf, userMessage } from "../shared/newChat";
import { ownsSession, isAside, NO_PROJECT, type CreateThreadInput, type Message, type Recurring, type Thread, type ThreadHead, type Worktree } from "../shared/types";
import { branchOf } from "./agent/agentTools";
import { cutOff } from "./agent/agents";
import { incomingSaved } from "./agent/incoming";
import { aiSettings, nameTask, replyTo } from "./ai";
import { track, trackStatusChange } from "./analytics";
import { nameBotByModel, nameNewBot } from "./botNames";
import { keepLatest } from "./chatSettings";
import { forgetBackgroundChat, noteBackgroundChat } from "./backgroundChats";
import { handOver } from "./checkpoints";
import { setRanks } from "./cloud";
import { noteTeamSend } from "./teamSync";
import { store } from "./data";
import { filesTree, git, hasCommit, worktreesOf } from "./git";
import type { Handlers } from "./ipc";
import { oneAtATime, sharePending } from "./layout";
import { messageInput } from "./messages";
import { currentSender, origin } from "./origin";
import { deleteTask, noProject } from "./projects";
import * as recurring from "./recurring";
import { going } from "./replies";
import { sendNowAtOnce, sendNowSoon } from "./queues";
import * as repoReviewers from "./repoReviewers";
import { allowWaiting, questionsAtSend } from "./requests";
import { liveProject, loadState, oneLine, say, stateChanged, stated, statedIfThere, steered, stopChat } from "./state";
import { acceptTeammate, appendSteers, type TeammateMessage } from "./steering";
import { isThreadId, type StoredProject } from "./store";
import { goOnPastMerge, nameBranch, newWorktree } from "./taskLife";

/** Use the selected worktree or create one when the project has a folder. */
async function worktreeFor(project: StoredProject | null, { worktreePath, baseBranch }: CreateThreadInput, name: string, chatId: string) {
  if (baseBranch !== undefined && (worktreePath !== null || !project?.path)) throw new Error("Only a new worktree in a Git repository can start from a branch.");
  if (worktreePath === null) return project?.path ? newWorktree(project.path, name, baseBranch, chatId) : null;
  const worktrees = project?.path ? (await worktreesOf(project.path)).worktrees : [];
  const worktree = worktrees.find((w) => w.path === worktreePath);
  if (!worktree) throw new Error("Worktree not found.");
  return worktree;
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
  const worktree = await worktreeFor(project, input, names.branch, id);
  const now = Date.now();
  const first = userMessage({ id: messageId, typed: text, files, createdAt: now, ...source });
  const thread: Thread = {
    id,
    projectId,
    ...placeOf(worktree),
    title: names.title,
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

/** Save a new chat and return its ID. The caller starts its first reply. */
export async function createThread(input: CreateThreadInput, repeat?: { automatic: boolean; hasCustomTitle: boolean }): Promise<string> {
  const saving = saveChat(newId(input.id), input, repeat?.automatic ?? false);
  // Till it's saved, what's asked of it waits: the page shows it at once, and may ask.
  if (input.id !== undefined) store.makes(input.id, saving);
  const { thread, worktree, given, text, files, fresh } = await saving;
  // A new task with no name given: its first line's till the model names it, unless it's renamed meanwhile; its new
  // worktree's branch too, unless it was given a name of its own.
  const branch = worktree?.isMain === false && !input.worktreeName?.trim() ? worktree : null;
  if (fresh && given === "" && text) void nameByModel(thread.id, thread.title, text, branch);
  track("chat_created", { new_worktree: fresh && worktree?.isMain === false, with_files: files.length > 0, has_custom_title: repeat?.hasCustomTitle ?? (given !== "") });
  return thread.id;
}

/**
 * A task named by the model (ai.ts nameTask) in place of `was`, its first line: unless it's been renamed since. The new
 * worktree made for it, on a branch named after its first line, its branch named after the model's name then (nameBranch):
 * first, so the page's told of both at once, and draws them in one go.
 *
 * Asked for as the chat's made, not once its reply's under way. That was 0.2 s faster to the first word, and was undone for
 * privacy (the user's call, Dec 22): it could send the first message to a model it never went to (the default or a provider
 * changed meanwhile, the reply stopped as it started, the message withdrawn or replaced). To wait again, it'd have to ask only
 * the very model the message was sent to, and check it's still the message right up to the renaming.
 */
async function nameByModel(threadId: string, was: string, text: string, worktree: Worktree | null): Promise<void> {
  const name = await nameTask(text);
  if (!name || name === was) return;
  const renamed = await store
    .update(threadId, (thread) => {
      if (thread.title !== was) return false;
      thread.title = name;
      return true;
    })
    .catch(() => false);
  if (!renamed) return;
  if (worktree) await nameBranch(worktree, name).catch((err: unknown) => console.error("couldn't name a task's branch after it:", err));
  stateChanged();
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
 * (Enter) goes 10 s after the newest of it came, the reply interrupted for it; `later` (⌘↩) once the turn's ended. An agent
 * waiting on the user's answer (`asked`) has its question put away by Enter's, so it goes at once, the reply interrupted before
 * the agent's told they wrote instead; one for later leaves the question up, the turn's end waiting on it. As a reply the user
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
    await store.update(threadId, (thread) => {
      appendSteers(thread);
      // The chat's gone on from its last reset: Undo reset's gone (main/edits.ts).
      delete thread.reset;
      thread.updatedAt = Date.now();
      const message = userMessage({ ...source, typed: text, files, createdAt: thread.updatedAt });
      thread.messages.push(message);
      noteTeamSend(thread, message);
    });
    // A reply may have started after the page chose the idle-chat path. Its cursor skips inputs already in the prompt.
    going(threadId)?.onQueued?.();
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
 * Where a task's agent works: on a branch of its own off the task's last commit (branchOf), so no two agents share a worktree;
 * in a repository with no commit to branch from yet, in the task's worktree.
 */
async function agentPlace(projectId: string | null, task: { worktreePath: string; worktreeLabel: string }, title: string): Promise<Place> {
  const repo = (await liveProject(projectId))?.path;
  return repo && (await hasCommit(repo)) ? placeOf(await branchOf(store, repo, task.worktreePath, title)) : task;
}

/**
 * A task's new agent saved, as `id`: a plain chat with the latest settings a task's chats start with, Agent N among the task's agents (its branches' too), on a
 * branch of its own (agentPlace); a task with no worktree's, linked to its own chat till it has one (startThread).
 */
function saveAgent(id: string, task: string): Promise<void> {
  return makingAgents(async () => {
    const threads = (await store.threads()).filter((t) => !t.archivedAt);
    // By its worktree; or by its own chat, a task with none (or whose worktree was made as + was pressed: the page asked by its
    // chat, not knowing it yet).
    const manager = threads.find((t) => t.worktreePath === task && !t.role) ?? threads.find((t) => t.id === task && !t.role);
    if (!manager) throw new Error("Session not found.");
    const { projectId, worktreePath, worktreeLabel } = manager;
    const { branches } = await store.layout();
    const inTask = (t: ThreadHead) => (worktreePath === null ? t.taskId === manager.id : t.worktreePath !== null && (t.worktreePath === worktreePath || branches[t.worktreePath] === worktreePath));
    const now = Date.now();
    const title = `Agent ${threads.filter((t) => t.role === "agent" && inTask(t)).length + 1}`;
    const place = worktreePath === null ? { worktreePath, worktreeLabel, taskId: manager.id } : await agentPlace(projectId, { worktreePath, worktreeLabel }, title);
    const thread: Thread = { id, projectId, ...place, title, createdAt: now, updatedAt: now, ...newSettings(await aiSettings(), "main"), role: "agent", parentId: manager.id, ...(await origin(manager)), messages: [] };
    await store.saveThread(thread);
  });
}

/** The agents of a task with no worktree: those linked to its own chat. */
const agentsLinkedTo = async (threadId: string) => (await store.threads()).filter((t) => t.taskId === threadId);

const withItsOwn = async (threadId: string) => chatFamily(await store.threads(), threadId);

/** A chat you archived or deleted, a child its parent waited on: its parent told, by a line (agent/agents.ts). Those that go with it, not. */
async function toldOf(ids: string[], how: "archived" | "deleted"): Promise<void> {
  for (const id of ids) {
    const thread = await store.thread(id);
    if (thread && !(thread.parentId && ids.includes(thread.parentId))) await cutOff(thread, how).catch((err: unknown) => console.error("An agent's parent couldn't be told of it:", err));
    else if (thread) forgetBackgroundChat(thread.id);
  }
}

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
 * A branch whose agent was deleted as a chat (its × clicked as it was made, before its tab knew its branch): deleted too, if
 * nothing else is there and it has nothing of its own: no commit its task hasn't, and its files as the task's are (it starts
 * with the task's uncommitted changes; the task's changed since, it's kept).
 */
async function dropUnusedBranch(thread: Thread): Promise<void> {
  const where = thread.worktreePath;
  const task = where ? (await store.layout()).branches[where] : undefined;
  if (!where || !task || !thread.projectId || (await store.threads()).some((t) => t.worktreePath === where)) return;
  const [ahead, its, tasks] = await Promise.all([git(task, "rev-list", "--count", `HEAD..${thread.worktreeLabel}`), filesTree(where), filesTree(task)]).catch(() => ["1", "", ""]);
  if (Number(ahead.trim()) === 0 && its === tasks) await deleteTask(thread.projectId, where);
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
  // Its agents, made while it waited, go with it: each on a branch of its own off its worktree, as its + makes them now.
  await makingAgents(async () => {
    for (const agent of await agentsLinkedTo(threadId)) {
      // A branch that can't be made: the task's worktree, as Start's made, its agent no less there.
      const place = worktree ? await agentPlace(thread.projectId, { worktreePath: worktree.path, worktreeLabel: worktree.label }, agent.title).catch(() => placeOf(worktree)) : placeOf(null);
      await store.update(agent.id, (t) => {
        Object.assign(t, place);
        if (worktree) delete t.taskId;
      });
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
  // A task's +, any task's: a plain chat beside its own, with the latest settings, on a branch of its own (the page shows it at once).
  // Agents link to the task's worktree or, if it has none, to its chat ID.
  createAgent: async (task, given) => {
    const id = newId(given);
    const saving = saveAgent(id, task);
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
    await keepLatest(kindOf(thread), next.model ?? "", asked);
    if (asked.autoApprove) allowWaiting(threadId);
    return state;
  },
  // A chat archived, or back: a task's own, its agents too (those of a task with no worktree, linked to it); and their side
  // chats, back only those archived with it (not one closed before).
  archiveThread: async (threadId, archived) => {
    const since = (await store.thread(threadId))?.archivedAt ?? 0;
    const ids = await withItsOwn(threadId);
    if (archived) await toldOf(ids, "archived");
    for (const id of ids) {
      const thread = await store.update(id, (t) => {
        if (archived) t.archivedAt ??= Date.now();
        else if (!t.sideOf || (t.archivedAt ?? 0) >= since) delete t.archivedAt;
        return t;
      });
      if (archived) stopChat(id);
      else if (thread.role === "background" && thread.parentId && !thread.archivedAt) noteBackgroundChat(thread.id, thread.parentId);
    }
    return loadState();
  },
  // A task's own chat deleted: its agents too (linked to it), as a worktree's task goes with its chats, and their side
  // chats; an agent's, its branch too if it's left with nothing (dropUnusedBranch).
  deleteThread: sharePending(async (threadId: string) => {
    if (!isThreadId(threadId)) throw new Error("Chat not found.");
    const thread = await store.thread(threadId);
    if (!thread) return loadState(); // A repeat, or already removed with its worktree.
    const ids = await withItsOwn(threadId);
    await toldOf(ids, "deleted");
    for (const id of ids) {
      stopChat(id);
      await store.deleteThread(id);
    }
    await dropUnusedBranch(thread);
    return stated(recurring.stopRepeating([thread]));
  }),
  // A task's Main agent closed (its tab's ×): the agent picked takes its place, its conversation the task's own chat's
  // now (its settings too: an agent from before each had its own, its model alone; a coding agent's session only if it worked in the same folder), its own chat deleted, its
  // branch kept if it has work on it; none picked, a new one starts there, the chat emptied. The task stays as it was: its
  // own chat's ID, title, place, status and who sees it.
  replaceManager: async (managerId, agentId) => {
    const [manager, sender, agent] = await Promise.all([store.need(managerId), currentSender(), agentId ? store.need(agentId) : null]);
    if (!ownsSession(manager, sender?.id)) throw new Error("Only the owner can close the Main agent.");
    stopChat(managerId);
    // The checkpoints of the conversation it takes on (checkpoints.ts), its own gone.
    await handOver(manager, agent);
    await store.update(managerId, (t) => {
      t.conversationId = randomUUID();
      delete t.steers;
      if (agent?.stopped) t.stopped = agent.stopped;
      else delete t.stopped;
      t.messages = agent?.messages ?? [];
      t.updatedAt = Date.now();
      if (agent) putSettings(t, agent.autoApprove === undefined ? inheritedSettings(t, agent.model) : inheritedSettings(agent));
      if (agent?.agentSession && agent.worktreePath === t.worktreePath) t.agentSession = agent.agentSession;
      else delete t.agentSession;
    });
    if (agent) {
      for (const id of await withItsOwn(agent.id)) {
        stopChat(id);
        await store.deleteThread(id);
      }
      await dropUnusedBranch(agent);
    }
    return loadState();
  },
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
    // Nothing written yet, it has a name (New bot): its instructions are written on its page, or by the session that builds it.
    if (!name.trim() && !instructions.trim()) throw new Error("A review bot needs a name, or what it checks.");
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
