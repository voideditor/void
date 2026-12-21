import type { UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PROVIDER_WANTED } from "../shared/settingsWords";
import { forAgent, userCall } from "../shared/spec";
import { open, savedLog, specOf } from "../shared/specState";
import type { AiSettings, ChatMode, ConnectMethod, Effort, Message, ModelOption, Thread } from "../shared/types";
import { settingsOf } from "../shared/chatSettings";
import { BOT_NAMING, modelChoices, NAMING, systemPrompt, type ToolContext } from "./agent";
import { releaseAttachments } from "./agent/attachments";
import { apiChunks, historyOf, howItEnded, modelSpec, nativeTools, NO_NATIVE, type Produced } from "./agent/loop";
import { promptContext } from "./agent/promptContext";
import { teamPrompt } from "./agent/team";
import { providerOf, track, trackReply } from "./analytics";
import { isBackgroundChat, onBusy } from "./backgroundChats";
import { checkpointed } from "./checkpoints";
import { CliAgents } from "./cli-agents";
import { agentAnswer, agentChunks, agentOnly } from "./cli-agents/reply";
import { messageOf, type Levels } from "./cli-agents/types";
import { compactNow } from "./compaction";
import { EnvVars } from "./envVars";
import { compactWhenIdle, notIdle, type IdleChats } from "./idle";
import { appWindow, emit, type Handlers } from "./ipc";
import { serialized } from "./layout";
import { notifyWaiting } from "./notify";
import { pluginHandlers, pluginTools } from "./plugins";
import { PluginStore } from "./plugins/store";
import { clearProjectKeys, keyHandlers, projectKeys } from "./projectKeys";
import { Providers, type ProviderModel } from "./providers";
import { askPage, endedAsStopped, failed, going, isClosing, outcomeOf, replies, saveStop, stopGoing, type Going, type ReplyOutcome } from "./replies";
import { ReplyDraft } from "./replyDrafts";
import { mockModel } from "./providers/mock";
import { answerRequest, ask, requestApproval, requestLabel } from "./requests";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { shellEnv } from "./shellEnv";
import { providerSignIn } from "./providerSignIn";
import { inputsAfter, needsFollowUp, takeSteers } from "./steering";
import { duringTurn, endTurn, type TurnStart } from "./turnEdits";
import { autoApprovedIn, defaultsOf, keepBefore, keepSettingsIn, save, saved } from "./chatSettings";
import type { Store } from "./store";

// For automated checks: keys skip the system keychain (whose first use can prompt), and replies come from a mock model.
const mockAi = process.argv.includes("--mock-ai");
const keysChanged = () => emit("saved-keys:changed");

let ended: (threadId: string, outcome: ReplyOutcome) => void = () => {};
let ai: { store: Store; providers: Providers; envVars: EnvVars; onChange: () => void } | null = null;
function app() {
  if (!ai) throw new Error("Replies start once the app's set up.");
  return ai;
}

export function onReplyEnded(listener: (threadId: string, outcome: ReplyOutcome) => void): void {
  ended = listener;
}
export { isBusy, isGoing, liveReply, replyFailed, replyingThreads, replyStarts, type ReplyOutcome } from "./replies";

/** A model ID a chat can keep; whether it's offered is up to its provider, so a reply checks, and falls back to the default. */
export const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/**
 * The user's Stop: the reply ends now, and what it hadn't taken in of what was sent as it went is sent at once (settle),
 * unless `keepSteers` (an edit's): the reply the edit asks for takes it in. Resolves once it's ended (its last save made), as
 * an edit waits for it to before the chat's rewound (edits.ts).
 */
export async function interrupt(threadId: string, keepSteers = false): Promise<void> {
  const reply = replies.get(threadId);
  if (reply?.state !== "asked") return stopGoing(threadId, reply, keepSteers);
  replies.delete(threadId);
  if (!keepSteers) await saveStop(app().store, threadId);
  app().onChange();
}

/** Asks the page to reply in the chat (its AI SDK Chat calls `reply`), again every 3 s while it hasn't (a window busy closing the last). */
export function replyTo(threadId: string): void {
  if (isClosing()) return;
  const was = replies.get(threadId);
  // One that's over, settling: it asks for its next itself.
  if (was?.state === "going" && was.over) was.more = true;
  if (was) return;
  // A background agent's: no window shows it, so the app replies itself, as it does a PR review's; one that can't start (no
  // model) has failed, which its parent's told of as any reply's end (agent/agents.ts).
  if (isBackgroundChat(threadId)) return void reply(threadId).catch(() => ended(threadId, "error"));
  askPage(threadId, () => app().store.thread(threadId), () => emit("chat:reply", threadId), () => app().onChange());
}

/**
 * A message the user added (a spec's, or a chat's with no reply going: one going takes a chat's in as a steer, steering.ts):
 * steered into the reply going, between its steps; else, if it's for the agent, a reply of its own.
 */
export async function specSent(threadId: string, message: Message): Promise<void> {
  const call = (await app().store.need(threadId)).mode === "spec" ? userCall(message.text) : null;
  const reply = going(threadId);
  if (reply && !reply.over) return reply.onQueued?.();
  if (!call || forAgent(call) || call.name === "message") replyTo(threadId);
  // A revoke taken back: a reply, if what it brings back has work left (asked for before the page has the state it's in, so
  // the page shows it started as it shows the item back).
  else if (call.name === "unrevoke" && (await workLeftOn(threadId, call.id))) replyTo(threadId);
}

async function workLeftOn(threadId: string, id: number): Promise<boolean> {
  const messages = (await app().store.thread(threadId))?.messages ?? [];
  return specOf(savedLog(messages), false).some((item) => item.id === id && open(item));
}

/** Wait for any write that chose between a message and a steer before the reply changed state. */
const afterPendingWrites = () => serialized(() => Promise.resolve());

/**
 * A reply ended: its steers left waiting, and what of them it took but never sent on, are sent then, all at once, and replied
 * to, however it ended (an edit's stop leaves them for the reply the edit asks for). New inputs without a subsequent
 * answer get one follow-up unless the user stopped the reply. None in an archived chat.
 */
async function settle(threadId: string, reply: Going, from: number): Promise<void> {
  if (reply.stopped && !reply.keepSteers) await saveStop(app().store, threadId).catch((err: unknown) => console.error("Couldn't save Stop:", err));
  await afterPendingWrites();
  const steered = !reply.keepSteers && ((await takeSteers(threadId)).length > 0 || reply.undelivered);
  const thread = await app().store.thread(threadId).catch(() => null);
  const again = !!thread && !thread.archivedAt && !(await app().store.worktreeArchived(thread.worktreePath).catch(() => true))
    && needsFollowUp(thread, reply, from, steered);
  // Only now is it over: what was sent as it replied asked for at once, so its chat never reads as idle between the two (a
  // board's row of its task would flash Ready and back).
  if (replies.get(threadId) === reply) replies.delete(threadId);
  if (again) replyTo(threadId);
}

/** A chat's steers with no reply to take them in (an Undo edit's): sent, and replied to. */
export async function sendSteers(threadId: string): Promise<void> {
  if (!replies.has(threadId) && (await takeSteers(threadId)).length > 0) replyTo(threadId);
}

const modeOf = (mode: unknown): ChatMode => (mode === "spec" ? "spec" : "chat");
/** Read once when a new task is made. A saved task never follows subsequent changes. */
export const defaultChatMode = async (): Promise<ChatMode> => modeOf((await saved()).mode);

export async function aiSettings(): Promise<AiSettings> {
  const [{ providers, models }, kept] = await Promise.all([app().providers.list(), saved()]);
  const first = { model: models.at(0)?.id ?? null, autoApprove: false };
  const latest = defaultsOf(kept, models, first);
  const own = { side: defaultsOf(kept.side ?? {}, models, latest), before: defaultsOf(kept.before ?? kept, models, first) };
  return { providers, models, ...latest, ...own, mode: modeOf(kept.mode) };
}
const settings = aiSettings;

/** The chat's own settings (shared/chatSettings.ts): its model, how hard it thinks, and whether it's fast. */
async function modelFor(thread: Thread) {
  const ai = await settings();
  const { option, effort, fast } = settingsOf(thread, ai);
  return { option, effort: effort ?? null, fast, models: ai.models, efforts: ai.efforts };
}

const languageModel = (option: ModelOption, effort: Effort | null, fast: boolean) => app().providers.languageModel(option, effort, fast, mockAi ? mockModel : undefined);

/** A short answer in a fresh turn without tools. For a task, never fall back to another provider if its model is gone. */
export async function quickAsk(system: string, prompt: string, ms: number, task?: Pick<Thread, "model">): Promise<string | null> {
  if (task && mockAi) return null;
  const { model: id, models, efforts } = await settings();
  const option = models.find((m) => m.id === (task?.model ?? id));
  if (!option) return null;
  const signal = AbortSignal.timeout(ms);
  const via = await app().providers.agentFor(option);
  // Its usual speed: fast mode's for the user's chats.
  if (via) return (await agentAnswer(via, { system, prompt, signal })).trim() || null;
  const { streamText } = await import("ai");
  const bounds = task ? { maxOutputTokens: 1200, maxRetries: 0 } : {};
  return (await streamText({ model: await languageModel(option, efforts[option.id] ?? null, false), system, prompt, abortSignal: signal, ...bounds }).text).trim() || null;
}

/** A short name for a task by what it asks (a review bot's, `bot`, by what it checks): the default model's; null with none, or no answer in time. */
export async function nameTask(text: string, bot = false): Promise<string | null> {
  const asked = await quickAsk(bot ? BOT_NAMING : NAMING, text.slice(0, 4000), 60_000).catch(() => null);
  const line = asked?.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const name = line.replace(/^["'`*#\s]+|["'`*.\s]+$/g, "").slice(0, 80);
  return (bot ? sentenceCase(name) : name) || null;
}

/**
 * A bot's name in sentence case, as asked of the model, should it answer in Title Case (the user's call, Dec 19: "no All
 * Cap Titles, it should be Sentence caps"): its first word capitalized, a later word lowercased where it's only capitalized
 * (Coverage), not where it's more (UI, PR, GitHub).
 */
export function sentenceCase(name: string): string {
  const [first = "", ...rest] = name.split(" ");
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest.map((word) => (/^[A-Z][a-z]+$/.test(word) ? word.toLowerCase() : word))].join(" ");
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
    // VOID_REAL_AGENTS: a check's stand-in account and data, its chats' agents (Claude Code, Codex…) the real ones here;
    // VOID_AGENT_BIN, stand-ins for them, there (cli-agents/types.ts). Looked for again (one signed out, say), or a model's
    // levels learned: the page's AI settings read again, not left offering a model that's gone till the model menu's opened.
    agents: new CliAgents(store.dir, { mock: mockAi && !process.env.VOID_REAL_AGENTS && !process.env.VOID_AGENT_BIN, env: shellEnv, changed: () => { onChange(); emit("ai:changed"); } }),
  });
  const envVars = new EnvVars(path.join(store.dir, "env-vars.json"), encryptor, keysChanged);
  const plugins = new PluginStore(store.dir, encryptor);
  ai = { store, providers, envVars, onChange };
  keepSettingsIn(path.join(store.dir, "chat-settings.json"));
  await keepBefore();
  // Which chats are busy, replying or asked to: how many of a chat's background agents are at work (backgroundChats.ts).
  onBusy(() => [...replies.keys()]);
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
    ...pluginHandlers(plugins),
    getAiSettings: settings,
    saveApiKey: (provider, key) => connect(provider, "key", { key }),
    providerChoices: () => providers.choices(),
    connectProvider: connect,
    ...providerSignIn(providers, settings),
    disconnectProvider: async (id) => {
      await providers.disconnect(id);
      return settings();
    },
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
    setChatMode: (mode) => {
      if (!["spec", "chat"].includes(mode)) throw new Error("Unknown task mode.");
      return andSettings(save(() => ({ mode })));
    },
    // What new tasks start with: a chat's own is its own (setChatSettings).
    setAutoApprove: (on) => andSettings(save(() => ({ autoApprove: on }))),
    answerRequest,
    ...keyHandlers(envVars, keysChanged),
    reply,
    stopReply: interrupt,
    compactChat,
    ownSystemPrompt: async () =>
      systemPrompt({ cwd: "<worktree>", worktreeLabel: "<branch>", spec: (await defaultChatMode()) === "spec", instructions: null, review: null, team: teamPrompt("<project>") }),
  } satisfies Partial<Handlers>;
}

/** The page can still answer a request sent just before the worktree was archived. */
async function threadForReply(id: string, cut: string | undefined): Promise<Thread | null> {
  await afterPendingWrites();
  const thread = await app().store.need(id);
  if (thread.archivedAt || (await app().store.worktreeArchived(thread.worktreePath))) return null;
  // A user's message, a retry going on from a partial reply, or Resume after reaching the step limit.
  const last = thread.messages.at(-1);
  if (last?.role !== "user" && last?.id !== cut && !last?.ranOut) throw new Error("There's no message to reply to.");
  if (thread.stopped) await update(id, (t) => {
    delete t.stopped;
  });
  return thread;
}

/**
 * Resolves once the reply's streaming; rejects if it can't start (no model, say). Asked by a window's chat, or by the app
 * itself for one no window shows (a PR review's: prReviews.ts), its chunks sent all the same.
 */
export async function reply(id: string, requested = false): Promise<void> {
  if (isClosing()) return;
  if (going(id)) throw new Error("Already replying.");
  // A delayed answer to chat:reply can arrive after Stop withdrew the request.
  if (requested && !replies.has(id)) return emit("ai:chunk", id, null);
  notIdle(id);
  const entry: Going = { state: "going", controller: new AbortController(), since: null, take: () => takeSteers(id), undelivered: false, message: null, stopped: false, keepSteers: false };
  replies.set(id, entry);
  const cut = failed.get(id) ?? undefined;
  failed.delete(id);
  let retry: string | null = null;
  try {
    const thread = await threadForReply(id, cut);
    if (!thread) {
      replies.delete(id);
      emit("ai:chunk", id, null);
      app().onChange();
      return;
    }
    // An empty failed continuation must not lose the partial answer that Retry resumes.
    const last = thread.messages.at(-1);
    if (last?.role === "assistant" && last.id === cut) retry = last.id;
    const draft = (entry.draft = new ReplyDraft(app().store, thread));
    entry.take = inputsAfter(thread);
    // Its files as they are kept as it's prepared, before its agent can change them (an edit can put them back; its edits count from them).
    const [prepared, from] = await Promise.all([prepare(thread, entry), checkpointed(thread)]);
    if (isClosing()) return;
    entry.since = Date.now();
    app().onChange();
    // It stays replying till settle knows whether another reply follows (asked for there), and only then is it told.
    void duringTurn(thread, from, (start) => run({ ...prepared, start }, draft, retry)).finally(() => {
      if (isClosing()) return;
      entry.over = true;
      void settle(id, entry, thread.messages.length).finally(() => {
        app().onChange();
        ended(id, outcomeOf(id, entry));
      });
    });
  } catch (err) {
    if (isClosing()) return;
    await entry.draft?.discard();
    replies.delete(id);
    failed.set(id, retry);
    // A new request received during failed startup still gets its own attempt.
    void afterPendingWrites().then(() => sendSteers(id));
    // Shown replying while it was asked or set up: not any more.
    app().onChange();
    throw err;
  }
}

/** A project's environment variables, which its agents' commands get: a preview's server's too, started again from its link. */
export const projectEnv = async (thread: Thread): Promise<Record<string, string>> => (await projectKeys(thread, app().envVars, keysChanged))?.values() ?? {};
export const clearProjectEnv = (projectId: string): Promise<void> => clearProjectKeys(app().envVars, projectId);

/** Reviews and their background helpers wait in the task chat. The review transcript has no input. */
async function requestDestination(thread: Thread) {
  const { store } = app();
  const window = appWindow();
  const owner = (thread.role === "background" && thread.parentId && (await store.thread(thread.parentId))) || thread;
  const shownIn = owner.reviewFor ? await store.need(owner.reviewFor) : owner;
  const notify = (what: string) => notifyWaiting(window, shownIn.id, shownIn.title, owner.reviewFor ? `${owner.title} · ${what}` : what);
  return { requestTarget: { threadId: shownIn.id, ...(owner.reviewFor && { reviewer: owner.title }) }, notify };
}

/** A provider may reuse a tool call id across simultaneous reviews in the same task. */
function requestAddress(ctx: ToolContext, toolCallId: string) {
  return { ...ctx.requestTarget, id: ctx.requestTarget.reviewer ? `${ctx.threadId}:${toolCallId}` : toolCallId };
}

/** Asks the user to allow a tool call (offering "always", for a plugin's), unless asking's off. */
const approval =
  (ctx: ToolContext, always: boolean) =>
  async (toolCallId: string, tool: string, summary: string): Promise<boolean | "always"> => {
    const chat = await app().store.thread(ctx.requestTarget.threadId);
    if (autoApprovedIn(chat, await saved().catch(() => ({})))) return true;
    ctx.notify(`${requestLabel({ kind: "approval", tool })}: ${summary}`);
    return requestApproval({ ...requestAddress(ctx, toolCallId), tool, summary, ...(always && { always }) }, ctx.signal, app().onChange);
  };

/** A reply being made: its chat as it began, its model, its tools' context, how it's going, and what makes its chunks. */
type Turn = { thread: Thread; option: ModelOption; ctx: ToolContext; entry: Going; produce: () => Promise<Produced> };

async function prepare(thread: Thread, entry: Going): Promise<Turn> {
  const { store, envVars, onChange, providers } = app();
  const { option, effort, fast, ...listed } = await modelFor(thread);
  if (!option) throw new Error(PROVIDER_WANTED.toReply);
  const via = await providers.agentFor(option);
  const { id } = thread;
  const { signal } = entry.controller;
  const { requestTarget, notify } = await requestDestination(thread);
  const ctx: ToolContext = {
    threadId: id,
    requestTarget,
    model: via ? agentOnly(option) : await providerModel(option, effort, fast),
    signal,
    approve: async (toolCallId, tool, summary) => (await approval(ctx, false)(toolCallId, tool, summary)) !== false,
    ask: (toolCallId, request) => {
      notify(requestLabel(request));
      return ask({ ...requestAddress(ctx, toolCallId), ...request }, signal, onChange);
    },
    native: via ? NO_NATIVE : await nativeTools(option, mockAi),
    plugins: {},
    notify,
    // The user's own, not the app's, a teammate's or another chat's.
    unread: async () => !!(await store.thread(id))?.steers?.some((s) => !s.app && !s.inboxId && !s.viaChat && !s.fromAgent),
    ...(await promptContext(store, thread, { model: option.id })),
    // The chat as saved, with the reply going where it took in the messages added as it ran.
    specItems: async () => {
      if (thread.mode !== "spec") return [];
      const kept = await store.thread(id);
      return kept ? modelSpec(kept, going(id)?.message ?? null) : [];
    },
    env: await projectKeys(thread, envVars, keysChanged),
    chatModels: modelChoices(listed.models),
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
  const { option, effort, fast } = await modelFor(thread);
  if (!option) throw new Error(PROVIDER_WANTED.toCompact);
  const via = await app().providers.agentFor(option);
  if (via) throw new Error(`${via.agent.name} keeps its own conversation's context, so there's nothing to compact here.`);
  const system = systemPrompt(await promptContext(app().store, thread, { model: option.id }));
  const data = await compactNow({ model: await languageModel(option, effort, fast), system, history: historyOf(thread), window: await app().providers.windowOf(option) });
  const message: Message = { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data }], createdAt: Date.now() };
  if (!(await update(id, (t) => void t.messages.push(message)))) throw new Error("Chat not found.");
  app().onChange();
  return message;
}

/** Forward chunks and record how the turn ended. A thrown stream still has a partial reply to save. */
async function forward(chunks: Produced["chunks"], send: (chunk: UIMessageChunk) => void) {
  const seen = new Set<string>();
  let steps = 0;
  let finishReason: string | undefined;
  try {
    for await (const chunk of chunks) {
      seen.add(chunk.type);
      if (chunk.type === "start-step") steps++;
      if (chunk.type === "finish") finishReason = chunk.finishReason;
      send(chunk);
    }
  } catch (err) {
    seen.add("error");
    send({ type: "error", errorText: messageOf(err) });
  }
  return { seen, steps, finishReason };
}

/**
 * Stream to the page and a recoverable draft. Only the final save changes the conversation, with what its turn changed in its
 * worktree (turnEdits.ts).
 */
async function run({ thread, option, ctx, entry, produce, start }: Turn & { start: TurnStart | null }, draft: ReplyDraft, retry: string | null): Promise<void> {
  const send = (chunk: UIMessageChunk | null) => emit("ai:chunk", thread.id, chunk);
  const began = Date.now();
  let steps = 0;
  let plugins: Awaited<ReturnType<typeof pluginTools>> | undefined;
  let tokens: Produced["tokens"];
  try {
    // One slow to connect is left out of this reply.
    plugins = await pluginTools(approval(ctx, true), ctx.signal);
    ctx.plugins = plugins.tools;
    const { chunks, resumed, usage, carry, idle, tokens: count } = await produce();
    tokens = count;
    const { readUIMessageStream } = await import("ai");
    // Stopped, the calls it had going end with it, saying so (each tool's own work stopped by `ctx.signal`: agent/index.ts).
    const [toPage, toMessage] = endedAsStopped(chunks, entry, thread.id).tee();
    const reading = (async () => {
      for await (const message of readUIMessageStream({ ...(resumed && { message: resumed }), stream: toMessage })) {
        entry.message = message;
        draft.update(message, resumed !== undefined);
      }
    })().catch(() => {});
    const { seen, finishReason, steps: taken } = await forward(toPage, send);
    steps = taken;
    await reading;
    if (isClosing()) return;
    const erred = seen.has("error");
    const { finished, ranOut } = howItEnded(seen, finishReason, steps);
    const kept = await draft.finish({ finished, ranOut, usage: usage?.(), edits: await endTurn(start, seen) });
    if (!kept || erred) failed.set(thread.id, kept ?? retry);
    // Its chat's summary begun for the next reply, near its window, before the page hears it's ended (and may send another);
    // and, if it's left idle, its compaction.
    if (!erred) {
      await carry?.().catch(() => {});
      compactWhenIdle(idleChats, thread.id, kept, idle);
    }
    if (!kept && finishReason === "content-filter") send({ type: "error", errorText: "The model declined to answer." });
  } catch (err) {
    if (isClosing()) return;
    if (!entry.message) await draft.discard();
    failed.set(thread.id, retry);
    send({ type: "error", errorText: messageOf(err) });
  } finally {
    plugins?.release();
    await releaseAttachments(ctx).catch((err: unknown) => console.error("Couldn’t remove temporary attachments", err));
    send(null);
    trackReply(option, { outcome: outcomeOf(thread.id, entry), steps, began, used: tokens?.() });
  }
}
