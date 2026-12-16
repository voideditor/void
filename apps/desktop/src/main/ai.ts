import type { UIMessage, UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { savedPart } from "../shared/compacting";
import { forAgent, userCall, weave } from "../shared/spec";
import { logOf, open, savedLog, specOf } from "../shared/specState";
import { hasSpec, type AiSettings, type ChatMode, type ChatRole, type ConnectMethod, type Effort, type Message, type ModelOption, type Thread } from "../shared/types";
import { backgroundModels, instructionsIn, NAMING, systemPrompt, type PromptContext, type TaskLead, type ToolContext } from "./agent";
import { apiChunks, historyOf, howItEnded, nativeTools, NO_NATIVE, steerIn, type Produced, type Steered } from "./agent/loop";
import { taskRepo, teamPrompt } from "./agent/team";
import { providerOf, track, trackReply } from "./analytics";
import { checkpointed } from "./checkpoints";
import { CliAgents } from "./cli-agents";
import { agentAnswer, agentChunks, agentOnly } from "./cli-agents/reply";
import { messageOf, type Levels } from "./cli-agents/types";
import { compactNow } from "./compaction";
import { EnvVars } from "./envVars";
import { isRepository } from "./git";
import { compactWhenIdle, notIdle, type IdleChats } from "./idle";
import { appWindow, emit, type Handlers } from "./ipc";
import { serialized } from "./layout";
import { notifyWaiting } from "./notify";
import { pluginTools } from "./plugins";
import { Providers, type ProviderModel } from "./providers";
import { mockModel } from "./providers/mock";
import { allowWaiting, answerRequest, ask, requestApproval, requestLabel } from "./requests";
import { reviewAccess } from "./reviewers";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { shellEnv } from "./shellEnv";
import { takeSteers } from "./steering";
import { specPath } from "./specFiles";
import { readJson, writeJson, type Store } from "./store";

// For automated checks: keys skip the system keychain (whose first use can prompt), and replies come from a mock model.
const mockAi = process.argv.includes("--mock-ai");

/** A chat's reply: asked of the page (its AI SDK Chat calls `reply`), or being made: set up, then streaming (`since`). */
type Reply = { state: "asked" } | Going;
interface Going extends Steered {
  state: "going";
  controller: AbortController;
  since: number | null;
  message: UIMessage | null;
  /** The user stopped it: a spec's messages sent meanwhile wait for them, rather than getting a reply of its own. */
  stopped: boolean;
  /** An edit stopped it: its steers wait for the reply the edit asks for. */
  keepSteers: boolean;
}
const replies = new Map<string, Reply>();
const going = (threadId: string) => {
  const reply = replies.get(threadId);
  return reply?.state === "going" ? reply : undefined;
};
/** Chats whose last reply failed: the message it was saved as far as (which a retry goes on from), or null. */
const failed = new Map<string, string | null>();
/** How a reply ended: as the agent ended it (or out of steps), stopped by the user, or failed. */
export type ReplyOutcome = "done" | "stopped" | "error";
let ended: (threadId: string, outcome: ReplyOutcome) => void = () => {};
let autoApprove = false;

let ai: { store: Store; providers: Providers; envVars: EnvVars; settingsFile: string; onChange: () => void } | null = null;
function app() {
  if (!ai) throw new Error("Replies start once the app's set up.");
  return ai;
}

export function onReplyEnded(listener: (threadId: string, outcome: ReplyOutcome) => void): void {
  ended = listener;
}
export const liveReply = (threadId: string): UIMessage | null => going(threadId)?.message ?? null;
const streaming = () => [...replies].flatMap(([id, reply]): [string, number][] => (reply.state === "going" && reply.since !== null ? [[id, reply.since]] : []));
export const replyingThreads = (): string[] => streaming().map(([id]) => id);
export const replyStarts = (): Record<string, number> => Object.fromEntries(streaming());
export const replyFailed = (threadId: string): boolean => failed.has(threadId);
/** A model ID a chat can keep; whether it's offered is up to its provider, so a reply checks, and falls back to the default. */
export const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/** Whether a reply's going in the chat: being set up, or streaming. */
export const isGoing = (threadId: string): boolean => !!going(threadId);

/**
 * The user's Stop: the reply ends now, and what it hadn't taken in of what was sent as it went is sent at once (settle),
 * unless `keepSteers` (an edit's): the reply the edit asks for takes it in. Resolves once it's ended (its last save made), as
 * an edit waits for it to before the chat's rewound (edits.ts).
 */
export async function interrupt(threadId: string, keepSteers = false): Promise<void> {
  const reply = replies.get(threadId);
  if (reply?.state === "asked") replies.delete(threadId);
  if (reply?.state !== "going") return;
  reply.stopped = true;
  reply.keepSteers = keepSteers;
  reply.controller.abort();
  for (let waited = 0; replies.has(threadId) && waited < 30_000; waited += 50) await new Promise((r) => setTimeout(r, 50));
}

/** Asks the page to reply in the chat (its AI SDK Chat calls `reply`), again every 3 s while it hasn't (a window busy closing the last). */
export function replyTo(threadId: string): void {
  if (replies.has(threadId)) return;
  replies.set(threadId, { state: "asked" });
  const askPage = (tries: number) => {
    emit("chat:reply", threadId);
    setTimeout(() => {
      if (replies.get(threadId)?.state === "asked" && tries > 1) askPage(tries - 1);
    }, 3000);
  };
  askPage(4);
}

/**
 * A message the user added (a spec's, or a chat's with no reply going: one going takes a chat's in as a steer, steering.ts):
 * steered into the reply going, between its steps; else, if it's for the agent, a reply of its own.
 */
export async function specSent(threadId: string, message: Message): Promise<void> {
  const call = userCall(message.text);
  const reply = going(threadId);
  if (reply) {
    if (reply.steering) void steerIn(reply.steering, [message]);
  } else if (forAgent(call) || call.name === "message") replyTo(threadId);
  // A revoke taken back: a reply, if what it brings back has work left (asked for before the page has the state it's in, so
  // the page shows it started as it shows the item back).
  else if (call.name === "unrevoke" && (await workLeftOn(threadId, call.id))) replyTo(threadId);
}

async function workLeftOn(threadId: string, id: number): Promise<boolean> {
  const messages = (await app().store.thread(threadId))?.messages ?? [];
  return specOf(savedLog(messages), false).some((item) => item.id === id && open(item));
}

/**
 * A reply ended: its steers left waiting, and what of them it took but never sent on, are sent then, all at once, and replied
 * to, however it ended (an edit's stop leaves them for the reply the edit asks for); else what a spec was sent as it ended, and
 * is for the agent, gets a reply of its own (unless the reply was stopped or failed). None in an archived chat.
 */
async function settle(threadId: string, reply: Going): Promise<void> {
  const steered = !reply.keepSteers && ((await reply.take()).length > 0 || reply.undelivered);
  if (!steered && (reply.stopped || failed.has(threadId))) return;
  const thread = await app().store.thread(threadId);
  if (!thread || thread.archivedAt) return;
  const after = thread.messages.slice(thread.messages.map((m) => m.role).lastIndexOf("assistant") + 1);
  if (steered || after.some((m) => m.role === "user" && forAgent(userCall(m.text)))) replyTo(threadId);
}

/** A chat's steers with no reply to take them in (an Undo edit's): sent, and replied to. */
export async function sendSteers(threadId: string): Promise<void> {
  if (!replies.has(threadId) && (await takeSteers(threadId)).length > 0) replyTo(threadId);
}

/** `fast`: the models whose fast mode is on. */
type SavedSettings = { model?: string; autoApprove?: boolean; efforts?: Record<string, Effort>; fast?: Record<string, boolean>; mode?: ChatMode; startInSpec?: Partial<Record<ChatRole, boolean>> };
const saved = async (): Promise<SavedSettings> => (await readJson<SavedSettings>(app().settingsFile)) ?? {};
const save = (change: (current: SavedSettings) => SavedSettings) =>
  serialized(async () => {
    const current = await saved();
    await writeJson(app().settingsFile, { ...current, ...change(current) });
  });
const modeOf = (mode: unknown): ChatMode => (mode === "spec" ? "spec" : "legacy");
/** What a chat with no mode of its own (from before chats had theirs) goes by. */
export const defaultChatMode = async (): Promise<ChatMode> => modeOf((await saved().catch(() => null))?.mode);
const ROLES: readonly string[] = ["manager", "agent", "reviewer"] satisfies ChatRole[];
/**
 * Whether new chats start in Spec mode, by who they are (Settings › Toggles), as saved: else Swarm Managers do (or as
 * the one mode new chats all started in was saved, before each had its own), agents and reviewers don't.
 */
const startInSpecOf = ({ mode, startInSpec }: SavedSettings): Record<ChatRole, boolean> => ({ manager: mode ? mode === "spec" : true, agent: false, reviewer: false, ...startInSpec });
/** Whether a new chat of `role` starts in Spec mode. */
export const startsInSpec = async (role: ChatRole): Promise<boolean> => startInSpecOf(await saved().catch(() => ({})))[role];

async function settings(): Promise<AiSettings> {
  const [{ providers, models }, kept] = await Promise.all([app().providers.list(), saved()]);
  const { model, efforts = {}, fast = {}, mode } = kept;
  const taken = Object.entries(efforts).filter(([id, effort]) => models.find((m) => m.id === id)?.efforts.includes(effort));
  const fastOn = Object.entries(fast).filter(([id, on]) => on && models.find((m) => m.id === id)?.fast);
  const picked = (models.find((m) => m.id === model) ?? models.at(0))?.id ?? null;
  return { providers, models, model: picked, autoApprove, efforts: Object.fromEntries(taken), fast: Object.fromEntries(fastOn), mode: modeOf(mode), startInSpec: startInSpecOf(kept) };
}

/** The chat's own model, unless its provider's gone since, else the default; how hard it thinks, and whether it's fast. */
async function modelFor(thread: Thread) {
  const { model, models, efforts, fast, mode } = await settings();
  const option = models.find((m) => m.id === thread.model) ?? models.find((m) => m.id === model);
  return { option, effort: (option && efforts[option.id]) ?? null, fast: option ? fast[option.id] === true : false, mode, models, efforts };
}

const languageModel = (option: ModelOption, effort: Effort | null, fast: boolean) => app().providers.languageModel(option, effort, fast, mockAi ? mockModel : undefined);

/** The default model's short answer, told by `system`, within `ms`: a coding agent's in a turn of its own with no tools, not kept. */
async function quickAsk(system: string, prompt: string, ms: number): Promise<string | null> {
  const { model: id, models, efforts } = await settings();
  const option = models.find((m) => m.id === id);
  if (!option) return null;
  const signal = AbortSignal.timeout(ms);
  const via = await app().providers.agentFor(option);
  // Its usual speed: fast mode's for the user's chats.
  if (via) return (await agentAnswer(via, { system, prompt, signal })).trim() || null;
  const { streamText } = await import("ai");
  return (await streamText({ model: await languageModel(option, efforts[option.id] ?? null, false), system, prompt, abortSignal: signal }).text).trim() || null;
}

/** A short name for a task by what it asks: the default model's; null with none, or no answer in time. */
export async function nameTask(text: string): Promise<string | null> {
  const asked = await quickAsk(NAMING, text.slice(0, 4000), 60_000).catch(() => null);
  const line = asked?.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.replace(/^["'`*#\s]+|["'`*.\s]+$/g, "").slice(0, 80) || null;
}

/** The checks' environment for finding providers: never the developer's own keys. */
function checksEnv(): Record<string, string> {
  const parsed: unknown = JSON.parse(process.env.VOID_PROVIDER_ENV || "{}");
  return Object.fromEntries(Object.entries(typeof parsed === "object" && parsed !== null ? parsed : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Settings › AI, and the chats' replies, streamed to the page. `onChange`: a reply started or ended, or a tool call waits for the user or no longer does. */
export async function registerAiIpc(store: Store, onChange: () => void) {
  const encryptor = mockAi ? fakeEncryptor : safeStorageEncryptor;
  const fixture = process.env.VOID_MODELS_PATH;
  // The coding agents run as their own programs, on the user's own plans: never for checks, but a real run's (VOID_REAL_AGENTS).
  const providers = new Providers(store.dir, new Secrets(path.join(store.dir, "api-keys.json"), encryptor), {
    mock: mockAi,
    env: async () => (mockAi ? checksEnv() : shellEnv()),
    ...(fixture === undefined ? {} : { catalogFixture: fixture }),
    // VOID_REAL_AGENTS: a check's stand-in account and data, its chats' agents (Claude Code, Codex…) the real ones here.
    agents: new CliAgents(store.dir, { mock: mockAi && !process.env.VOID_REAL_AGENTS, env: shellEnv, changed: onChange }),
  });
  const envVars = new EnvVars(path.join(store.dir, "env-vars.json"), encryptor);
  ai = { store, providers, envVars, settingsFile: path.join(store.dir, "chat-settings.json"), onChange };
  // An unreadable file means asking.
  autoApprove = (await saved().catch(() => null))?.autoApprove === true;
  const andSettings = async (change: Promise<unknown>) => {
    await change;
    return settings();
  };
  const connect = async (id: string, method: ConnectMethod, values: Record<string, string>) => {
    await providers.connect(id, method, values);
    track("provider_connected", { provider: providerOf(id), method });
    return settings();
  };
  return {
    getAiSettings: settings,
    saveApiKey: (provider, key) => connect(provider, "key", { key }),
    providerChoices: () => providers.choices(),
    connectProvider: connect,
    disconnectProvider: (id) => andSettings(providers.disconnect(id)),
    setModel: async (model) => {
      if (!(await settings()).models.some((m) => m.id === model)) throw new Error("Unknown model.");
      return andSettings(save(() => ({ model })));
    },
    setEffort: async (model, effort) => {
      if (!(await settings()).models.find((m) => m.id === model)?.efforts.includes(effort)) throw new Error("Unknown effort.");
      return andSettings(save((current) => ({ efforts: { ...current.efforts, [model]: effort } })));
    },
    setFast: async (model, on) => {
      if (!(await settings()).models.find((m) => m.id === model)?.fast) throw new Error("This model has no fast mode.");
      return andSettings(save((current) => ({ fast: { ...current.fast, [model]: on } })));
    },
    setChatMode: (mode) => andSettings(save(() => ({ mode }))),
    setStartInSpec: (role, on) => {
      if (!ROLES.includes(role)) throw new Error("Unknown kind of chat.");
      return andSettings(save((current) => ({ startInSpec: { ...current.startInSpec, [role]: on } })));
    },
    setAutoApprove: async (on) => {
      await save(() => ({ autoApprove: on }));
      autoApprove = on;
      if (on) allowWaiting();
      return settings();
    },
    answerRequest,
    // Only their names ever leave the main process.
    envVarNames: (projectId) => envVars.names(projectId),
    removeEnvVar: async (projectId, name) => {
      await envVars.remove(projectId, name);
      return envVars.names(projectId);
    },
    reply,
    stopReply: interrupt,
    compactChat,
    ownSystemPrompt: async () =>
      systemPrompt({ cwd: "<worktree>", worktreeLabel: "<branch>", spec: true, specFile: null, lead: null, branch: false, instructions: null, review: null, team: await teamPrompt("<owner/repository>") }),
  } satisfies Partial<Handlers>;
}

/**
 * Resolves once the reply's streaming; rejects if it can't start (no model, say). Asked by a window's chat, or by the app
 * itself for one no window shows (a PR review's: prReviews.ts), its chunks sent all the same.
 */
export async function reply(id: string): Promise<void> {
  if (going(id)) throw new Error("Already replying.");
  notIdle(id);
  const entry: Going = { state: "going", controller: new AbortController(), since: null, steering: null, take: () => takeSteers(id), undelivered: false, message: null, stopped: false, keepSteers: false };
  replies.set(id, entry);
  const cut = failed.get(id) ?? undefined;
  failed.delete(id);
  try {
    const thread = await app().store.thread(id);
    if (!thread) throw new Error("Chat not found.");
    // A reply to the user's message; or (a retry) going on from one cut off partway.
    const last = thread.messages.at(-1);
    // Or one that ran out of steps (Resume).
    if (last?.role !== "user" && last?.id !== cut && !last?.ranOut) throw new Error("There's no message to reply to.");
    // Its files as they are kept as it's prepared, before its agent can change them (an edit can put them back).
    const [turn] = await Promise.all([prepare(thread, entry), checkpointed(thread)]);
    entry.since = Date.now();
    app().onChange();
    void run(turn).finally(() => {
      replies.delete(id);
      app().onChange();
      void settle(id, entry);
      ended(id, outcomeOf(id, entry));
    });
  } catch (err) {
    replies.delete(id);
    failed.set(id, null);
    // What was sent as it was set up: sent, as messages, all at once.
    void takeSteers(id);
    throw err;
  }
}

/** A project's environment variables, which its agents' commands get: a preview's server's too, started again from its link. */
export const projectEnv = async (projectId: string | null | undefined): Promise<Record<string, string>> => (projectId ? app().envVars.values(projectId) : {});

/** Asks the user to allow a tool call (offering "always", for a plugin's), unless asking's off. */
const approval =
  (ctx: ToolContext, always: boolean) =>
  (toolCallId: string, tool: string, summary: string): Promise<boolean | "always"> => {
    if (autoApprove) return Promise.resolve(true);
    ctx.notify(`${requestLabel({ kind: "approval", tool })}: ${summary}`);
    return requestApproval({ id: toolCallId, threadId: ctx.threadId, tool, summary, ...(always && { always }) }, ctx.signal, app().onChange);
  };

/** A reply being made: its chat as it began, its model, its tools' context, how it's going, and what makes its chunks. */
type Turn = { thread: Thread; option: ModelOption; ctx: ToolContext; entry: Going; produce: () => Promise<Produced> };

async function prepare(thread: Thread, entry: Going): Promise<Turn> {
  const { store, envVars, onChange, providers } = app();
  const { option, effort, fast, mode, ...listed } = await modelFor(thread);
  if (!option) throw new Error("Add a provider in Settings to get replies.");
  const via = await providers.agentFor(option);
  const window = appWindow();
  const { id, projectId } = thread;
  const { signal } = entry.controller;
  const notify = (what: string) => notifyWaiting(window, id, thread.title, what);
  const ctx: ToolContext = {
    threadId: id,
    model: via ? agentOnly(option) : await providerModel(option, effort, fast),
    signal,
    approve: async (toolCallId, tool, summary) => (await approval(ctx, false)(toolCallId, tool, summary)) !== false,
    ask: (toolCallId, request) => {
      notify(requestLabel(request));
      return ask({ id: toolCallId, threadId: id, ...request }, signal, onChange);
    },
    native: via ? NO_NATIVE : await nativeTools(option, mockAi),
    plugins: {},
    notify,
    ...(await promptContext(thread, thread.mode ?? mode, option.id)),
    // The chat as saved, with the reply going where it took in the messages added as it ran.
    specItems: async () => {
      const kept = await store.thread(id);
      return kept ? specOf(logOf(kept, going(id)?.message ?? null), true) : [];
    },
    env: projectId ? { names: () => envVars.names(projectId), values: () => envVars.values(projectId), set: (name, value) => envVars.set(projectId, name, value) } : null,
    ...backgroundModels({ option, via, ...listed, call: (picked, thinks) => providerModel(picked, thinks, false), agentFor: (picked) => providers.agentFor(picked) }),
  };
  // An agent's told its default effort too, where it says one (its own config's might be another), and its word for fast.
  const chat = via && { ...via, effort: effort ?? option.defaultEffort ?? null, fast: fast ? via.fastMode : null };
  const produce = chat
    ? () => agentChunks({ thread, ctx, store, via: chat, steers: entry, learned: (levels: Levels) => void providers.learned(chat, levels).catch(() => {}), keep: (session) => update(id, (t) => void (t.agentSession = { agent: chat.agent.id, id: session })) })
    : async () => apiChunks({ thread, option, window: await providers.windowOf(option), ctx, store, reply: entry });
  return { thread, option, ctx, entry, produce };
}

/** A model the AI SDK's loop calls itself: not a gateway model's name. */
async function providerModel(option: ModelOption, effort: Effort | null, fast: boolean): Promise<ProviderModel> {
  const model = await languageModel(option, effort, fast);
  if (typeof model === "string") throw new Error(`${option.label} can't be called here.`);
  return model;
}

/** What the system prompt says that's the chat's, read for each reply. A task's reviewer reads the task's worktree, not its own. */
async function promptContext(thread: Thread, mode: ChatMode, model: string): Promise<PromptContext> {
  const review = await reviewAccess(thread);
  if (review) return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions: await instructionsIn(review.cwd), spec: false, specFile: null, lead: null, branch: false, review, team: null };
  const cwd = thread.worktreePath;
  const specFile = mode === "legacy" && hasSpec(thread) ? specPath(app().store.dir, thread.id) : null;
  const team = await teamPrompt(await taskRepo(thread, app().store));
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions: cwd ? await instructionsIn(cwd) : null, spec: mode === "spec", specFile, lead: await leadOf(thread, model), branch: thread.role === "agent", review: null, team };
}

/** The task a swarm manager leads: its chat has no role, in a project's repository's worktree that isn't a task's branch. */
async function leadOf(thread: Thread, model: string): Promise<TaskLead | null> {
  const { store } = app();
  const { projectId, worktreePath: task } = thread;
  if (thread.role || !projectId || !task || Object.hasOwn((await store.layout()).branches, task) || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId)?.path;
  return repo ? { repo, task, projectId, model, ...(thread.teamId && { teamId: thread.teamId }) } : null;
}

/** Changes the chat as saved, in turn with every other write to it: false if it's gone. */
const update = (threadId: string, change: (thread: Thread) => void) =>
  serialized(async () => {
    const thread = await app().store.thread(threadId);
    if (!thread) return false;
    change(thread);
    await app().store.saveThread(thread);
    return true;
  });

/** The app's chats, to compact one once it's left idle (idle.ts): the page told of it as of a message of the app's (reports.ts). */
const idleChats: IdleChats = { replying: (id) => replies.has(id), thread: (id) => app().store.thread(id), update, saved: (id) => emit("chat:saved", id) };

/** The user's /compact: the chat's summary, saved as a message of its own, which later replies go on from. */
async function compactChat(id: string): Promise<Message> {
  if (replies.has(id)) throw new Error("Wait for the reply to end, then compact.");
  const thread = await app().store.thread(id);
  if (!thread) throw new Error("Chat not found.");
  const { option, effort, fast, mode } = await modelFor(thread);
  if (!option) throw new Error("Add a provider in Settings to compact.");
  const via = await app().providers.agentFor(option);
  if (via) throw new Error(`${via.agent.name} keeps its own conversation's context, so there's nothing to compact here.`);
  const system = systemPrompt(await promptContext(thread, thread.mode ?? mode, option.id));
  const data = await compactNow({ model: await languageModel(option, effort, fast), system, history: historyOf(thread), window: await app().providers.windowOf(option) });
  const message: Message = { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data }], createdAt: Date.now() };
  if (!(await update(id, (t) => void t.messages.push(message)))) throw new Error("Chat not found.");
  app().onChange();
  return message;
}

/** How a reply ended, for analytics. */
const outcomeOf = (threadId: string, entry: Going): ReplyOutcome => {
  if (entry.stopped) return "stopped";
  return failed.has(threadId) ? "error" : "done";
};

/** Runs a reply: its chunks to the page as they come and into its message, saved once they end; then null to the page. */
async function run({ thread, option, ctx, entry, produce }: Turn): Promise<void> {
  const send = (chunk: UIMessageChunk | null) => emit("ai:chunk", thread.id, chunk);
  const began = Date.now();
  let steps = 0;
  let release = () => {};
  let tokens: Produced["tokens"];
  try {
    // One slow to connect is left out of this reply.
    const plugins = await pluginTools(approval(ctx, true), ctx.signal);
    ctx.plugins = plugins.tools;
    release = plugins.release;
    const produced = await produce();
    const { chunks, resumed, usage, carry, idle } = produced;
    tokens = produced.tokens;
    const { readUIMessageStream } = await import("ai");
    const [toPage, toMessage] = chunks.tee();
    const reading = (async () => {
      for await (const message of readUIMessageStream({ ...(resumed && { message: resumed }), stream: toMessage })) entry.message = message;
    })().catch(() => {});
    const seen = new Set<string>();
    let finishReason: string | undefined;
    for await (const chunk of toPage) {
      seen.add(chunk.type);
      if (chunk.type === "start-step") steps++;
      if (chunk.type === "finish") finishReason = chunk.finishReason;
      send(chunk);
    }
    await reading;
    const erred = seen.has("error");
    const { finished, ranOut } = howItEnded(seen, finishReason, steps);
    const kept = entry.message ? await saveReply(thread.id, entry.message, { from: thread.messages.length, resumes: resumed !== undefined, finished, ranOut, usage: usage?.() }) : null;
    if (!kept || erred) failed.set(thread.id, kept);
    // Its chat's summary begun for the next reply, near its window, before the page hears it's ended (and may send another);
    // and, if it's left idle, its compaction.
    if (!erred) await carry?.().catch(() => {});
    if (!erred) compactWhenIdle(idleChats, thread.id, kept, idle);
    if (!kept && finishReason === "content-filter") send({ type: "error", errorText: "The model declined to answer." });
  } catch (err) {
    failed.set(thread.id, null);
    send({ type: "error", errorText: messageOf(err) });
  } finally {
    release();
    send(null);
    trackReply(option, { outcome: outcomeOf(thread.id, entry), steps, began, used: tokens?.() });
  }
}

/**
 * Saves the reply after the chat's first `from` messages (in place of the last of them, if it `resumes` it), the messages
 * added while it ran where it took them in, splitting it; the ID of its last piece, which says whether it `finished` and how
 * big the chat was as the model last saw it, and whether it `ranOut` of steps; null with nothing to save.
 */
async function saveReply(threadId: string, reply: UIMessage, o: { from: number; resumes: boolean; finished: boolean; ranOut: boolean; usage: number | undefined }): Promise<string | null> {
  const parts = reply.parts.filter(savedPart);
  if (!parts.some((part) => part.type !== "step-start" && part.type !== "steering-message")) return null;
  let last: string | null = null;
  await update(threadId, (thread) => {
    const now = Date.now();
    const woven = weave(thread.messages.slice(o.from), parts).map((piece, i): Message => {
      if ("user" in piece) return piece.user;
      last = i === 0 ? reply.id : `${reply.id}-${i}`;
      return { id: last, role: "assistant", text: piece.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n"), parts: piece.parts, createdAt: now };
    });
    const newest = [...woven].reverse().find((m) => m.role === "assistant");
    if (newest && o.usage) newest.usage = o.usage;
    if (newest && o.finished) newest.finished = true;
    if (newest && o.ranOut) newest.ranOut = true;
    thread.messages = [...thread.messages.slice(0, o.resumes ? o.from - 1 : o.from), ...woven];
    thread.updatedAt = now;
  });
  return last;
}
