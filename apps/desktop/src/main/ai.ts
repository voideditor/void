import type { Experimental_Steering as Steering, UIMessage, UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { forAgent, userCall, weave } from "../shared/spec";
import { logOf, open, savedLog, specOf } from "../shared/specState";
import { hasSpec, type AiSettings, type ChatMode, type ConnectMethod, type Effort, type Message, type ModelOption, type Thread } from "../shared/types";
import { createTools, instructionsIn, systemPrompt } from "./agent";
import type { NativeTools, PromptContext, TaskLead, ToolContext } from "./agent/context";
import { ASK_TEXT_TOOL } from "./agent/user";
import { modelOf, providerOf, track } from "./analytics";
import { CliAgents } from "./cli-agents";
import { agentReply } from "./cli-agents/reply";
import { agentSubagentTool } from "./cli-agents/subagent";
import type { Levels } from "./cli-agents/types";
import { compactNow, compactor, errorWords, estimate, fromLatest, type Prompt } from "./compaction";
import { EnvVars } from "./envVars";
import { isRepository } from "./git";
import { appWindow, emit, type Handlers } from "./ipc";
import { serialized } from "./layout";
import { notifyWaiting } from "./notify";
import { pluginTools } from "./plugins";
import { Providers, type AgentModelOf, type ProviderModel } from "./providers";
import { allowWaiting, answerRequest, ask, requestApproval, requestLabel } from "./requests";
import { reviewAccess } from "./reviewers";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { shellEnv } from "./shellEnv";
import { specPath } from "./specFiles";
import { worktreeChanged } from "./status";
import { readJson, writeJson, type Store } from "./store";

// For automated checks: keys skip the system keychain (whose first use can prompt), and replies come from a mock model.
const mockAi = process.argv.includes("--mock-ai");
const MAX_STEPS = 50;
const NO_IMAGE = "[An image, not sent: this model doesn't take images.]";
const NAMING = "You name a task on a software project's board by what it asks. Reply with only its name: two to six plain words, no quotes, no period at its end.";

/** A reply being set up, then streaming (`since`). */
interface Going {
  controller: AbortController;
  since: number | null;
  steering: Steering | null;
  message: UIMessage | null;
}
const going = new Map<string, Going>();
/** Chats whose last reply failed: the message it was saved as far as (which a retry goes on from), or null. */
const failed = new Map<string, string | null>();
/** Chats the page was asked to reply in, whose reply hasn't begun. */
const starting = new Set<string>();
/** Chats whose reply the user stopped: what they sent meanwhile waits for them, rather than getting a reply of its own. */
const halted = new Set<string>();
/** Models whose provider refused a request's images, while the app runs. */
const textOnly = new Set<string>();
let ended: (threadId: string) => void = () => {};
let autoApprove = false;

interface Ai {
  store: Store;
  providers: Providers;
  envVars: EnvVars;
  settingsFile: string;
  onChange: () => void;
}
let ai: Ai | null = null;
function app(): Ai {
  if (!ai) throw new Error("Replies start once the app's set up.");
  return ai;
}

export function onReplyEnded(listener: (threadId: string) => void): void {
  ended = listener;
}
export const liveReply = (threadId: string): UIMessage | null => going.get(threadId)?.message ?? null;
const streaming = () => [...going].flatMap(([id, reply]): [string, number][] => (reply.since === null ? [] : [[id, reply.since]]));
export const replyingThreads = (): string[] => streaming().map(([id]) => id);
export const replyStarts = (): Record<string, number> => Object.fromEntries(streaming());
export const replyFailed = (threadId: string): boolean => failed.has(threadId);
/** A model ID a chat can keep; whether it's offered is up to its provider, so a reply checks, and falls back to the default. */
export const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/** The user's Stop: the reply ends now, and none starts for what it hadn't taken in. */
export function interrupt(threadId: string): void {
  starting.delete(threadId);
  const reply = going.get(threadId);
  if (!reply) return;
  halted.add(threadId);
  reply.controller.abort();
}

/** Asks the page to reply in the chat (its AI SDK Chat calls `reply`), again every 3 s while it hasn't (a window busy closing the last). */
export function replyTo(threadId: string): void {
  if (going.has(threadId) || starting.has(threadId)) return;
  starting.add(threadId);
  const askPage = (tries: number) => {
    emit("chat:reply", threadId);
    setTimeout(() => {
      if (starting.has(threadId) && tries > 1) askPage(tries - 1);
    }, 3000);
  };
  askPage(4);
}

/** A message the user added: steered into the reply going, between its steps; else, if it's for the agent, a reply of its own. */
export function specSent(threadId: string, message: Message): void {
  const call = userCall(message.text);
  const reply = going.get(threadId);
  if (reply) {
    if (reply.steering) void steer(reply.steering, message);
  } else if (forAgent(call) || call.name === "message") replyTo(threadId);
  // A revoke taken back: a reply, if what it brings back has work left.
  else if (call.name === "unrevoke") void workLeftOn(threadId, call.id).then((left) => left && replyTo(threadId));
}

async function steer(steering: Steering, message: Message): Promise<void> {
  const { convertToModelMessages } = await import("ai");
  const user = (await convertToModelMessages([{ role: "user", parts: (message.parts ?? [{ type: "text", text: message.text }]).map(fileAsText) }])).at(0);
  if (user?.role === "user") await steering.steer(user, { id: message.id });
}

async function workLeftOn(threadId: string, id: number): Promise<boolean> {
  const messages = (await app().store.thread(threadId))?.messages ?? [];
  return specOf(savedLog(messages), false).some((item) => item.id === id && open(item));
}

/** A reply ended: what was sent as it ended, and is for the agent, gets a reply of its own (unless the reply was stopped or failed). */
async function settle(threadId: string): Promise<void> {
  if (halted.delete(threadId) || failed.has(threadId)) return;
  const messages = (await app().store.thread(threadId))?.messages ?? [];
  const after = messages.slice(messages.map((m) => m.role).lastIndexOf("assistant") + 1);
  if (after.some((m) => m.role === "user" && forAgent(userCall(m.text)))) replyTo(threadId);
}

interface SavedSettings {
  model?: string;
  autoApprove?: boolean;
  efforts?: Record<string, Effort>;
  /** The models whose fast mode is on. */
  fast?: Record<string, boolean>;
  mode?: ChatMode;
}
const saved = async (): Promise<SavedSettings> => (await readJson<SavedSettings>(app().settingsFile)) ?? {};
const save = (change: (current: SavedSettings) => SavedSettings) =>
  serialized(async () => {
    const current = await saved();
    await writeJson(app().settingsFile, { ...current, ...change(current) });
  });
const modeOf = (mode: unknown): ChatMode => (mode === "legacy" ? "legacy" : "spec");
/** The mode new chats start in: what a chat with none of its own goes by. */
export const defaultChatMode = async (): Promise<ChatMode> => modeOf((await saved().catch(() => null))?.mode);

async function settings(): Promise<AiSettings> {
  const [{ providers, models }, { model, efforts = {}, fast = {}, mode }] = await Promise.all([app().providers.list(), saved()]);
  const taken = Object.entries(efforts).filter(([id, effort]) => models.find((m) => m.id === id)?.efforts.includes(effort));
  const fastOn = Object.entries(fast).filter(([id, on]) => on === true && models.find((m) => m.id === id)?.fast);
  const picked = (models.find((m) => m.id === model) ?? models.at(0))?.id ?? null;
  return { providers, models, model: picked, autoApprove, efforts: Object.fromEntries(taken), fast: Object.fromEntries(fastOn), mode: modeOf(mode) };
}

/** The chat's own model, unless its provider's gone since, else the default; how hard it thinks, and whether it's fast. */
async function modelFor(thread: Thread) {
  const { model, models, efforts, fast, mode } = await settings();
  const option = models.find((m) => m.id === thread.model) ?? models.find((m) => m.id === model);
  return { option, effort: (option && efforts[option.id]) ?? null, fast: option ? fast[option.id] === true : false, mode };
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
  if (!via) {
    const { streamText } = await import("ai");
    return (await streamText({ model: await languageModel(option, efforts[option.id] ?? null, false), system, prompt, abortSignal: signal }).text).trim() || null;
  }
  let said = "";
  const options = { cwd: noFolder(), model: via.model, effort: null, fast: null, session: null, prompt, system, mcp: null, ephemeral: true, signal, env: await shellEnv() };
  await via.agent.run(via.found, {
    ...options,
    approve: async () => false,
    emit: (event) => {
      if (event.type === "text") said += event.delta;
    },
  });
  return said.trim() || null;
}

/** A short name for a task by what it asks: the default model's; null with none, or no answer in time. */
export async function nameTask(text: string): Promise<string | null> {
  const asked = await quickAsk(NAMING, text.slice(0, 4000), 60_000).catch(() => null);
  const line = asked?.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return line.replace(/^["'`*#\s]+|["'`*.\s]+$/g, "").slice(0, 80) || null;
}

/** Something a task can go in (a swarm, a project): its id, and what it's about. */
type Choice = { id: string; about: string };

/** The choice `task` belongs to: the default model's pick; with no answer, the one sharing the most words with it, two at least. */
async function pick(told: string, task: string, choices: Choice[]): Promise<string | null> {
  if (choices.length === 0) return null;
  const listed = choices.map((c) => `- ${c.id} | ${c.about.replace(/\s+/g, " ").slice(0, 400)}`).join("\n");
  const reply = await quickAsk(`${told} Reply with only JSON: {"pick":"<its id>"} or {"pick":null}.`, `${listed}\n\nThe task:\n${task}`, 20_000).catch(() => null);
  let picked: unknown;
  try {
    const parsed: unknown = JSON.parse(/\{[^{}]*\}/.exec(reply ?? "")?.[0] ?? "");
    picked = typeof parsed === "object" && parsed !== null && "pick" in parsed ? parsed.pick : undefined;
  } catch {
    // No answer to read.
  }
  if (picked === null) return null;
  return choices.find((c) => c.id === picked)?.id ?? byWords(task, choices);
}

const OFTEN = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "add", "make", "fix", "should", "when"]);
function byWords(task: string, choices: Choice[]): string | null {
  const words = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !OFTEN.has(w)));
  const mine = words(task);
  const [best] = choices.map((c) => ({ id: c.id, shared: [...words(c.about)].filter((w) => mine.has(w)).length })).sort((a, b) => b.shared - a.shared);
  return best && best.shared >= 2 ? best.id : null;
}

export const pickSwarm = (task: string, swarms: Choice[]) =>
  pick("You put a task from a software project's backlog into the swarm it belongs to: a task being worked on now. Pick the one whose work it's part of (the same feature, page or area), or none if none clearly fits.", task, swarms);

/** The checks' environment for finding providers: never the developer's own keys. */
function checksEnv(): Record<string, string> {
  const parsed: unknown = JSON.parse(process.env.VOID_PROVIDER_ENV || "{}");
  return Object.fromEntries(Object.entries(typeof parsed === "object" && parsed !== null ? parsed : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/** Settings › AI, and the chats' replies, streamed to the page. `onChange`: a reply started or ended, or a tool call waits for the user or no longer does. */
export async function registerAiIpc(store: Store, onChange: () => void) {
  const encryptor = mockAi ? fakeEncryptor : safeStorageEncryptor;
  const fixture = process.env.VOID_MODELS_PATH;
  // The coding agents run as their own programs, on the user's own plans: never for checks.
  const providers = new Providers(store.dir, new Secrets(path.join(store.dir, "api-keys.json"), encryptor), {
    mock: mockAi,
    env: async () => (mockAi ? checksEnv() : shellEnv()),
    ...(fixture === undefined ? {} : { catalogFixture: fixture }),
    agents: new CliAgents(store.dir, { mock: mockAi, env: shellEnv, changed: onChange }),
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
      return andSettings(save((current) => ({ fast: { ...current.fast, [model]: on === true } })));
    },
    setChatMode: (mode) => andSettings(save(() => ({ mode }))),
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
    ownSystemPrompt: () => systemPrompt({ cwd: "<worktree>", worktreeLabel: "<branch>", spec: true, specFile: null, lead: null, instructions: null, review: null }),
  } satisfies Partial<Handlers>;
}

/** Resolves once the reply's streaming; rejects if it can't start (no model, say). */
async function reply(id: string): Promise<void> {
  if (going.has(id)) throw new Error("Already replying.");
  const entry: Going = { controller: new AbortController(), since: null, steering: null, message: null };
  going.set(id, entry);
  const cut = failed.get(id) ?? undefined;
  failed.delete(id);
  starting.delete(id);
  try {
    const thread = await app().store.thread(id);
    if (!thread) throw new Error("Chat not found.");
    // A reply to the user's message; or (a retry) going on from one cut off partway.
    const last = thread.messages.at(-1);
    if (last?.role !== "user" && last?.id !== cut) throw new Error("There's no message to reply to.");
    const { turn, produce } = await prepare(thread, entry);
    entry.since = Date.now();
    app().onChange();
    void run(turn, produce).finally(() => {
      going.delete(id);
      app().onChange();
      void settle(id);
      ended(id);
    });
  } catch (err) {
    going.delete(id);
    failed.set(id, null);
    throw err;
  }
}

/** Asks the user to allow a tool call (offering "always", for a plugin's), unless asking's off. */
const approval =
  (ctx: ToolContext, always: boolean) =>
  (toolCallId: string, tool: string, summary: string): Promise<boolean | "always"> => {
    if (autoApprove) return Promise.resolve(true);
    ctx.notify(`${requestLabel({ kind: "approval", tool })}: ${summary}`);
    return requestApproval({ id: toolCallId, threadId: ctx.threadId, tool, summary, ...(always && { always }) }, ctx.signal, app().onChange);
  };

/** A reply being made: its chat as it began, its model, its tools' context, and how it's going. */
interface Turn {
  thread: Thread;
  option: ModelOption;
  ctx: ToolContext;
  entry: Going;
}

async function prepare(thread: Thread, entry: Going): Promise<{ turn: Turn; produce: () => Promise<Produced> }> {
  const { store, envVars, onChange } = app();
  const { option, effort, fast, mode } = await modelFor(thread);
  if (!option) throw new Error("Connect a provider in Settings to get replies.");
  const via = await app().providers.agentFor(option);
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
    native: via ? NO_NATIVE : await nativeTools(option),
    plugins: {},
    notify,
    ...(await promptContext(thread, thread.mode ?? mode, option.id)),
    // The chat as saved, with the reply going where it took in the messages added as it ran.
    specItems: async () => {
      const saved = await store.thread(id);
      return saved ? specOf(logOf(saved, going.get(id)?.message ?? null), true) : [];
    },
    env: projectId ? { names: () => envVars.names(projectId), values: () => envVars.values(projectId), set: (name, value) => envVars.set(projectId, name, value) } : null,
  };
  const turn = { thread, option, ctx, entry };
  if (!via) return { turn, produce: () => apiChunks(turn) };
  // An agent's told its default effort too, where it says one: its own config's might be another.
  const chat = { ...via, effort: effort ?? option.defaultEffort ?? null, fast: fast ? via.fastMode : null };
  return { turn, produce: () => agentChunks(turn, chat) };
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
  if (review) return { cwd: review.cwd, worktreeLabel: thread.worktreeLabel, instructions: await instructionsIn(review.cwd), spec: false, specFile: null, lead: null, review };
  const cwd = thread.worktreePath;
  const specFile = mode === "legacy" && hasSpec(thread) ? specPath(app().store.dir, thread.id) : null;
  return { cwd, worktreeLabel: thread.worktreeLabel, instructions: cwd ? await instructionsIn(cwd) : null, spec: mode === "spec", specFile, lead: await leadOf(thread, model), review: null };
}

/** The task a swarm manager leads: its chat has no role, in a project's repository's worktree that isn't a task's branch. */
async function leadOf(thread: Thread, model: string): Promise<TaskLead | null> {
  const { store } = app();
  const { projectId, worktreePath: task } = thread;
  if (thread.role || !projectId || !task || Object.hasOwn((await store.layout()).branches, task) || !(await isRepository(task))) return null;
  const repo = (await store.projects()).find((p) => p.id === projectId)?.path;
  return repo ? { repo, task, projectId, model } : null;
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

const historyOf = (thread: Thread): UIMessage[] => savedLog(thread.messages).map((m) => ({ ...m, parts: m.parts.map(fileAsText) }));

/** The user's /compact: the chat's summary, saved as a message of its own, which later replies go on from. */
async function compactChat(id: string): Promise<Message> {
  if (going.has(id) || starting.has(id)) throw new Error("Wait for the reply to end, then compact.");
  const thread = await app().store.thread(id);
  if (!thread) throw new Error("Chat not found.");
  const { option, effort, fast, mode } = await modelFor(thread);
  if (!option) throw new Error("Connect a provider in Settings to compact.");
  const via = await app().providers.agentFor(option);
  if (via) throw new Error(`${via.agent.name} keeps its own conversation's context, so there's nothing to compact here.`);
  const system = systemPrompt(await promptContext(thread, thread.mode ?? mode, option.id));
  const data = await compactNow({ model: await languageModel(option, effort, fast), system, history: historyOf(thread), window: await app().providers.windowOf(option) });
  const message: Message = { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data }], createdAt: Date.now() };
  if (!(await update(id, (t) => void t.messages.push(message)))) throw new Error("Chat not found.");
  app().onChange();
  return message;
}

/** A reply's chunks, the cut-off reply they go on from (if any), and the last call's tokens. */
interface Produced {
  chunks: ReadableStream<UIMessageChunk>;
  resumed: UIMessage | undefined;
  usage: () => number | undefined;
}

/** Runs a reply: its chunks to the page as they come and into its message, saved once they end; then null to the page. */
async function run({ thread, option, ctx, entry }: Turn, produce: () => Promise<Produced>): Promise<void> {
  const send = (chunk: UIMessageChunk | null) => emit("ai:chunk", thread.id, chunk);
  const began = Date.now();
  let steps = 0;
  let release = () => {};
  try {
    // One slow to connect is left out of this reply.
    const plugins = await pluginTools(approval(ctx, true), ctx.signal);
    ctx.plugins = plugins.tools;
    release = plugins.release;
    const { chunks, resumed, usage } = await produce();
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
    // Ended as the agent ended it: not stopped, failed or out of steps.
    const finished = !seen.has("abort") && !erred && finishReason === "stop";
    const saved = entry.message ? await saveReply(thread.id, entry.message, { from: thread.messages.length, resumes: resumed !== undefined, finished, usage: usage() }) : null;
    if (!saved || erred) failed.set(thread.id, saved);
    if (!saved && finishReason === "content-filter") send({ type: "error", errorText: "The model declined to answer." });
  } catch (err) {
    failed.set(thread.id, null);
    send({ type: "error", errorText: errorText(err) });
  } finally {
    release();
    send(null);
    const outcome = halted.has(thread.id) ? "stopped" : failed.has(thread.id) ? "error" : "done";
    track("reply_finished", { ...modelOf(option), outcome, steps, seconds: Math.round((Date.now() - began) / 1000) });
  }
}

/** The AI SDK's loop: the chat from its latest compaction, steered between steps, compacted as it nears the window. */
async function apiChunks({ thread, option, ctx, entry }: Turn): Promise<Produced> {
  const { experimental_createSteering, stepCountIs, streamText, toUIMessageStream, wrapLanguageModel } = await import("ai");
  const tools = createTools(ctx, app().store);
  const history = historyOf(thread);
  // A retry goes on from the reply cut off: from its last whole step, for the model.
  const last = history.at(-1);
  const resumed = last?.role === "assistant" ? last : undefined;
  const { compaction, after, messages } = await fromLatest(resumed ? [...history.slice(0, -1), ...wholeSteps(resumed)] : history, tools);
  const system = systemPrompt(ctx);
  const startSize = () => measuredSize(thread, after) ?? estimate(JSON.stringify(messages)) + estimate(system) + estimate(JSON.stringify(Object.keys(tools)));
  const compactions = compactor({ model: ctx.model, system, tools, window: await app().providers.windowOf(option), signal: ctx.signal, latest: compaction, startSize });
  const steering = experimental_createSteering();
  entry.steering = steering;
  let usage: number | undefined;
  const result = streamText({
    model: wrapLanguageModel({
      model: ctx.model,
      middleware: {
        // Images to a model that takes none, as lines; refused for its images (whatever the catalog says), sent again without
        // them, and so from then on; rejected as too long, once, the chat's compacted and the call made again.
        wrapStream: async ({ params, model }) => {
          const send = async (prompt: Prompt) => model.doStream({ ...params, prompt: textOnly.has(option.id) ? withoutImages(prompt) : prompt });
          try {
            return await send(params.prompt).catch((error: unknown) => {
              if (textOnly.has(option.id) || !refusesImages(error)) throw error;
              textOnly.add(option.id);
              return send(params.prompt);
            });
          } catch (error) {
            const prompt = await compactions.overflow(error, params.prompt);
            if (!prompt) throw error;
            return await send(prompt);
          }
        },
      },
    }),
    system,
    messages,
    prepareStep: compactions.prepareStep,
    tools,
    // A reply ends once it says it waits on the user; a spec's goes on with the other items.
    stopWhen: [stepCountIs(MAX_STEPS), ({ steps }) => !ctx.spec && !!steps.at(-1)?.toolResults.some((r) => r.toolName === ASK_TEXT_TOOL)],
    experimental_steering: steering,
    onStepFinish: ({ toolCalls, usage: used }) => {
      if (ctx.cwd && toolCalls.length > 0) worktreeChanged(ctx.cwd);
      usage = (used.inputTokens ?? 0) + (used.outputTokens ?? 0) || undefined;
    },
    abortSignal: ctx.signal,
    // Claude models other than Haiku hand turns their safety classifiers decline to a fallback model.
    ...(option.provider === "anthropic" && option.id !== "claude-haiku-5-5" && { providerOptions: { anthropic: { fallbacks: "default" } } }),
  });
  let step = 0;
  const chunks = toUIMessageStream({
    stream: result.stream,
    generateMessageId: randomUUID,
    sendReasoning: false,
    onError: errorText,
    ...(resumed && { originalMessages: [resumed] }),
    messageMetadata: ({ part }) => (part.type === "start" ? { from: thread.messages.length, ...(resumed && { resumes: true }) } : undefined),
  }).pipeThrough(
    // A compaction shows before the step it was made for.
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        const made = chunk.type === "start-step" ? compactions.made.get(step++) : undefined;
        if (made) controller.enqueue({ type: "data-compaction", id: made.id, data: made.data });
        controller.enqueue(chunk);
      },
    }),
  );
  return { chunks, resumed, usage: () => usage };
}

/** The chat's size as the model last measured it (its last reply since the compaction), and what's come since. */
function measuredSize(thread: Thread, after: UIMessage[]): number | null {
  const usageOf = (m: UIMessage) => (m.role === "assistant" ? thread.messages.find((t) => t.id === m.id)?.usage : undefined);
  const measured = after.flatMap((m, i) => (usageOf(m) === undefined ? [] : [{ usage: usageOf(m) ?? 0, i }])).at(-1);
  return measured ? measured.usage + estimate(JSON.stringify(after.slice(measured.i + 1))) : null;
}

/** A coding agent's turn, with the chat's system prompt and tools; its conversation's kept with the chat, and the next goes on with it. */
async function agentChunks({ thread, ctx }: Turn, via: AgentModelOf & { effort: Effort | null; fast: string | null }): Promise<Produced> {
  const { agent, found, model, effort, fast } = via;
  const chat = { agent, found, model, effort, fast, learned: (levels: Levels) => void app().providers.learned(via, levels).catch(() => {}), env: await shellEnv() };
  const tools = { ...createTools(ctx, app().store), agent: agentSubagentTool(ctx, app().store, chat) };
  const session = thread.agentSession?.agent === via.agent.id ? thread.agentSession.id : null;
  let write: (chunk: UIMessageChunk) => void = () => {};
  let close = () => {};
  const chunks = new ReadableStream<UIMessageChunk>({
    start(controller) {
      write = (chunk) => controller.enqueue(chunk);
      close = () => controller.close();
    },
  });
  write({ type: "start", messageId: randomUUID(), messageMetadata: { from: thread.messages.length } });
  void agentReply({
    ...chat,
    session,
    prompt: thread.messages.at(-1)?.role === "assistant" ? "Go on from where you stopped." : agentPrompt(thread, session !== null),
    system: systemPrompt(ctx),
    cwd: ctx.cwd ?? noFolder(),
    tools,
    ephemeral: false,
    signal: ctx.signal,
    approve: ({ id, tool, summary }) => ctx.approve(id ?? randomUUID(), tool, summary),
    write: (chunk) => {
      if (chunk.type === "tool-output-available" && ctx.cwd) worktreeChanged(ctx.cwd);
      write(chunk);
    },
  })
    .then(async ({ session: next }) => {
      if (next) await update(thread.id, (t) => void (t.agentSession = { agent: via.agent.id, id: next }));
      write({ type: "finish", finishReason: ctx.signal.aborted ? "other" : "stop" });
    })
    .catch((error: unknown) => write({ type: "error", errorText: errorText(error) }))
    .finally(close);
  return { chunks, resumed: undefined, usage: () => undefined };
}

/** Saved besides text and finished tool calls (one cut off before its result can't be sent back to a model). */
const KEPT = new Set(["step-start", "steering-message", "data-compaction"]);

/**
 * Saves the reply after the chat's first `from` messages (in place of the last of them, if it `resumes` it), the messages
 * added while it ran where it took them in, splitting it; the ID of its last piece, which says whether it `finished` and how
 * big the chat was as the model last saw it; null with nothing to save.
 */
async function saveReply(threadId: string, reply: UIMessage, o: { from: number; resumes: boolean; finished: boolean; usage: number | undefined }): Promise<string | null> {
  const parts = reply.parts.filter((part) =>
    part.type === "text" ? part.text.trim() !== "" : KEPT.has(part.type) || ("toolCallId" in part && (part.state === "output-available" || part.state === "output-error")),
  );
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
    thread.messages = [...thread.messages.slice(0, o.resumes ? o.from - 1 : o.from), ...woven];
    thread.updatedAt = now;
  });
  return last;
}

/** A text file goes to the model as text: providers take few kinds of file (Anthropic plain text and PDFs, OpenAI PDFs). */
function fileAsText(part: UIMessage["parts"][number]): UIMessage["parts"][number] {
  if (part.type !== "file" || !part.mediaType.startsWith("text/")) return part;
  const comma = part.url.indexOf(",");
  const data = part.url.slice(comma + 1);
  const text = part.url.slice(0, comma).endsWith(";base64") ? Buffer.from(data, "base64").toString("utf8") : decodeURIComponent(data);
  return { type: "text", text: `<attachment filename="${part.filename ?? ""}">\n${text}\n</attachment>` };
}

/** A reply cut off partway, up to its last whole step (one whose tool calls have results); none, if it has none. */
function wholeSteps(reply: UIMessage): UIMessage[] {
  const start = reply.parts.map((part) => part.type).lastIndexOf("step-start");
  const whole = reply.parts.slice(start + 1).some((part) => "toolCallId" in part && (part.state === "output-available" || part.state === "output-error"));
  const parts = whole ? reply.parts : reply.parts.slice(0, Math.max(start, 0));
  return parts.some((part) => part.type !== "step-start") ? [{ ...reply, parts }] : [];
}

/** A coding agent's model, never called (its replies are its turns), as a chat's tools need one. */
function agentOnly(option: ModelOption): ProviderModel {
  const refuse = () => Promise.reject(new Error(`${option.label} runs as its own program.`));
  return { specificationVersion: "v3", provider: option.provider, modelId: option.id, supportedUrls: {}, doGenerate: refuse, doStream: refuse };
}

/** Where an agent works for a chat with no folder. */
function noFolder(): string {
  const dir = path.join(os.tmpdir(), "void-no-folder");
  mkdirSync(dir, { recursive: true });
  return dir;
}

const wordsOf = (message: Message) =>
  (message.parts ?? [{ type: "text" as const, text: message.text }])
    .map(fileAsText)
    .flatMap((part) => (part.type === "text" ? [part.text] : part.type === "file" ? [NO_IMAGE] : []))
    .filter(Boolean)
    .join("\n\n");

/** An agent's turn's prompt: the user's messages since its last reply; with a new conversation, the chat so far quoted before them. */
function agentPrompt(thread: Thread, goingOn: boolean): string {
  const lastReply = thread.messages.map((m) => m.role).lastIndexOf("assistant");
  const now = thread.messages.slice(lastReply + 1).flatMap((m) => (m.role === "user" ? [wordsOf(m)] : [])).join("\n\n");
  const before = thread.messages.slice(0, lastReply + 1);
  if (goingOn || before.length === 0) return now;
  const said = before.map((m) => {
    if (m.role === "user") return `User: ${wordsOf(m)}`;
    const words = (m.parts ?? []).flatMap((part) => (part.type === "text" ? [part.text] : "toolCallId" in part ? [`[${part.type.replace(/^tool-/, "")}]`] : []));
    return `You: ${words.join("\n") || m.text}`;
  });
  return `<conversation-so-far>\n${said.join("\n\n")}\n</conversation-so-far>\n\n${now}`;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

const NO_NATIVE: NativeTools = { textEditor: null, webSearch: null };

/** Tools Anthropic's and OpenAI's APIs define; their web search runs on their servers, so not for the mock model. */
async function nativeTools(option: ModelOption): Promise<NativeTools> {
  if (option.provider === "anthropic") {
    const { anthropic } = await import("@ai-sdk/anthropic");
    return { textEditor: anthropic.tools.textEditor_20250728, webSearch: mockAi ? null : anthropic.tools.webSearch_20250305({ maxUses: 5 }) };
  }
  if (option.provider === "openai") {
    const { openai } = await import("@ai-sdk/openai");
    return { textEditor: null, webSearch: mockAi ? null : openai.tools.webSearch({}) };
  }
  return NO_NATIVE;
}

/** Bedrock's "doesn't support the image field", OpenAI's "image_url is only supported by certain models", and the like. */
function refusesImages(error: unknown): boolean {
  const text = errorWords(error);
  return /\bimage/i.test(text) && /(?:doesn't|does not|not) support|unsupported|only supported|not allowed|remove (?:the )?image/i.test(text);
}

const NOTE = { type: "text" as const, text: NO_IMAGE };
const isImage = (part: object) => "mediaType" in part && typeof part.mediaType === "string" && part.mediaType.startsWith("image");
type ToolResult = Extract<Extract<Prompt[number], { role: "tool" }>["content"][number], { type: "tool-result" }>;
const resultWithoutImages = (part: ToolResult): ToolResult =>
  part.output.type === "content" ? { ...part, output: { ...part.output, value: part.output.value.map((item) => (isImage(item) ? NOTE : item)) } } : part;

function withoutImages(prompt: Prompt): Prompt {
  return prompt.map((message) => {
    switch (message.role) {
      case "system":
        return message;
      case "user":
        return { ...message, content: message.content.map((part) => (isImage(part) ? NOTE : part)) };
      case "assistant":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? resultWithoutImages(part) : isImage(part) ? NOTE : part)) };
      case "tool":
        return { ...message, content: message.content.map((part) => (part.type === "tool-result" ? resultWithoutImages(part) : part)) };
    }
  });
}

const failedOnce = new Set<string>();
const promptText = (m: Prompt[number]) => (typeof m.content === "string" ? m.content : m.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
const PROVIDER_NAMES: Partial<Record<string, string>> = { anthropic: "Anthropic", openai: "OpenAI" };
type MockCall = { prompt: Prompt; providerOptions?: unknown; reasoning?: unknown };

/** The mock's commands answered in words (a check's view of what the model's sent), and how many ms before they start. */
const MOCK_SAYS: Partial<Record<string, [number, (call: MockCall) => string]>> = {
  "/messages": [50, ({ prompt }) => prompt.flatMap((m) => (m.role === "system" ? [] : [`${m.role}: ${promptText(m).replace(/\s+/g, " ").slice(0, 60)}`])).join("\n\n")],
  "/system": [100, ({ prompt }) => prompt.flatMap((m) => (m.role === "system" ? [m.content] : [])).join("\n")],
  "/no images": [50, ({ prompt }) => mockNoImages(prompt)],
  "/options": [100, ({ providerOptions }) => JSON.stringify(providerOptions ?? {})],
  "/reasoning": [100, ({ reasoning }) => JSON.stringify(reasoning ?? null)],
};

/**
 * The model for checks (`--mock-ai`): it streams Markdown quoting the message, word by word. "/tool <name> <json>" calls that
 * tool, then reports its result (several "/tool" lines call each in turn); "fail", "fail long", "/fail once" (last) and
 * "/overflow" fail as a provider can; the commands above answer in words.
 */
async function mockModel(option: ModelOption): Promise<ProviderModel> {
  const [{ simulateReadableStream }, { MockLanguageModelV4 }] = await Promise.all([import("ai"), import("ai/test")]);
  return new MockLanguageModelV4({
    provider: option.provider,
    modelId: option.id,
    doStream: async ({ prompt, providerOptions, reasoning, maxOutputTokens }) => {
      // Its tokens, as a model would count them: a token about four characters.
      const input = Math.ceil(JSON.stringify(prompt).length / 4);
      const finish = (reason: "stop" | "tool-calls", output: number) => ({
        type: "finish" as const,
        finishReason: { unified: reason, raw: undefined },
        usage: { inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: output, text: output, reasoning: undefined } },
      });
      const stream = <C>(delay: number, gap: number, chunks: C[]) => ({ stream: simulateReadableStream({ initialDelayInMs: delay, chunkDelayInMs: gap, chunks }) });
      const say = (text: string, delay = 50, gap = 1) =>
        stream(delay, gap, [
          { type: "text-start" as const, id: "text" },
          ...text.split(/(?<= )/).map((delta) => ({ type: "text-delta" as const, id: "text", delta })),
          { type: "text-end" as const, id: "text" },
          finish("stop", Math.ceil(text.length / 4)),
        ]);
      const compacted = prompt.some((m) => m.role === "user" && promptText(m).startsWith("<conversation-checkpoint>"));
      // This turn: the user's message, then each tool call so far and its result.
      const turn = prompt.slice(prompt.map((m) => m.role).lastIndexOf("user"));
      const first = turn.at(0);
      const said = first?.role === "user" ? promptText(first) : "";
      // Its words, past a spec item's number (as earlier versions numbered them too).
      const spoken = said.replace(/^\[(?:text \d+|response(?: \d+| "[^"]*")?|add to \d+|question|\d+)\] ?/, "");
      if (spoken.trim() === "fail") throw new Error("The mock request failed.");
      if (spoken.trim() === "fail long") throw new Error(`Failed after 3 attempts. Last error: Cannot connect to API: getaddrinfo ENOTFOUND ${"bedrock-runtime.us-east-1.amazonaws.com/".repeat(6)}`);
      const asked = spoken.replace(/(?:^|\n)\/fail once\s*$/, "");
      if (/You MUST summarize the conversation above|Update the existing checkpoint in the conversation above/.test(said)) return say(mockSummary(prompt, said, compacted));
      if (asked.trim().startsWith("/overflow") && !compacted) throw new Error("prompt is too long: 213000 tokens > 200000 maximum");
      if (asked.startsWith("<conversation-checkpoint>")) return say(`**${option.label}** (mock) went on from the summary.`);
      // Naming a task: what its line "AI title: …" says, else its first line.
      if (prompt.some((m) => m.role === "system" && m.content === NAMING)) return say(/^AI title: (.+)$/m.exec(said)?.[1] ?? said.replace(/\n[\s\S]*/, ""));
      const command = MOCK_SAYS[asked.trim()];
      if (command) return say(command[1]({ prompt, providerOptions, reasoning }), command[0]);
      // A reviewer's round: it fails work that says "do not ship".
      const verdict = asked.includes("do not ship") ? { verdict: "fail", summary: "It says do not ship", critique: "Take out what says do not ship." } : { verdict: "pass", summary: "It does what the spec asks" };
      const calls = (asked.includes("End with finish_review.") ? `/tool finish_review ${JSON.stringify(verdict)}` : asked).trim().split(/\n(?=\/tool\s)/).map((line) => /^\/tool\s+([\w-]+)\s*([\s\S]*)$/.exec(line));
      const call = calls[0] ? calls[turn.filter((m) => m.role === "tool").length] : null;
      if (call) {
        const [, toolName = "", input = ""] = call;
        return stream(100, 10, [{ type: "tool-call" as const, toolCallId: `call-${randomUUID().slice(0, 8)}`, toolName, input: input.trim() || "{}" }, finish("tool-calls", 0)]);
      }
      // As a dropped connection would, after its tool calls; the first time only, so a retry goes on.
      if (asked !== spoken && !failedOnce.has(said)) {
        failedOnce.add(said);
        throw new Error("Cannot connect to API: the mock's connection dropped.");
      }
      const last = turn.at(-1);
      if (last?.role === "tool") {
        const result = last.content.find((part) => part.type === "tool-result");
        return say(`Tool result: ${JSON.stringify(result && "output" in result ? result.output : null).slice(0, 4000)}`, 100, 10);
      }
      return say(mockReply(option, asked, maxOutputTokens), 300, 40);
    },
  });
}

/** A summary in compaction.ts's template, of the user's words it was sent, as messages or as text. */
function mockSummary(prompt: Prompt, said: string, compacted: boolean): string {
  const asks = prompt.flatMap((m) => {
    const text = promptText(m);
    if (m.role !== "user" || text.startsWith("<conversation-checkpoint>")) return [];
    const before = text.replace(/\n\n(?:You MUST summarize|Update the existing checkpoint)[\s\S]*/, "");
    if (before !== text) return [...before.matchAll(/^\[User\]: (.*)$/gm)].map((match) => match[1] ?? "");
    return /^(?:You MUST summarize|Update the existing checkpoint|The previous response did not)/.test(text) ? [] : [text];
  });
  const notes = [...(compacted ? ["- Updated from the checkpoint before"] : []), ...(/\n\n(?:You MUST summarize|Update the existing checkpoint)/.test(said) ? ["- Sent as text"] : [])];
  return ["## Objective", `- ${asks[0]?.slice(0, 60) ?? "(none)"}`, "", "## Important Context", `- Asked: ${asks.map((a) => a.replace(/^\[\w+(?: \d+)?\] /, "").slice(0, 40)).join(" | ")}`, ...notes].join("\n");
}

/** Refuses a request with images in it, as Bedrock does for a model that takes none; else says how many were left out. */
function mockNoImages(prompt: Prompt): string {
  type Part = Exclude<Prompt[number], { role: "system" }>["content"][number] | Extract<ToolResult["output"], { type: "content" }>["value"][number];
  const parts = prompt.flatMap((m): Part[] => (m.role === "system" ? [] : m.content)).flatMap((p): Part[] => (p.type === "tool-result" && p.output.type === "content" ? p.output.value : [p]));
  if (parts.some(isImage)) throw new Error("This model doesn't support the image field for user messages. Remove image and try again.");
  return `No images here: ${parts.filter((p) => p.type === "text" && p.text === NO_IMAGE).length} left out.`;
}

function mockReply(option: ModelOption, asked: string, maxOutputTokens: number | undefined): string {
  const table = ["| Provider | Model |", "| --- | --- |", `| ${PROVIDER_NAMES[option.provider] ?? option.provider} | \`${option.id}\` |`];
  const code = ["```ts", 'const reply = "done";', "```", "", "```bash", "echo mock-run-button", "```"];
  const most = maxOutputTokens ? ["", `At most ${maxOutputTokens} tokens.`] : [];
  return [`**${option.label}** (mock) got:`, "", asked.replace(/^/gm, "> "), "", "- Streamed over IPC", "- Rendered as *Markdown*", "", ...code, "", ...table, ...most].join("\n");
}
