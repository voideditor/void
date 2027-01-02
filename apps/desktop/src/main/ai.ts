import type { UIMessageChunk } from "ai";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { PROVIDER_WANTED, signedOut } from "../shared/settingsWords";
import type { AiSettings, ConnectMethod, Effort, Message, ModelOption, OutsideUse, Thread } from "../shared/types";
import { firstModel, settingsOf } from "../shared/chatSettings";
import { awaitsReply } from "../shared/messages";
import { NAMING } from "../shared/internalPrompts";
import { BOT_NAMING, modelChoices, systemPrompt, type ToolContext } from "./agent";
import { releaseAttachments } from "./agent/attachments";
import { apiChunks, historyOf, howItEnded, nativeTools, noReply, NO_NATIVE, type Produced } from "./agent/loop";
import { promptContext } from "./agent/promptContext";
import { teamPrompt } from "./agent/team";
import { firstRun } from "./account";
import { newInstall, providerOf, track, trackNotStarted, trackReply } from "./analytics";
import { isBackgroundChat, onBusy } from "./backgroundChats";
import { checkpointed } from "./checkpoints";
import { CliAgents } from "./cli-agents";
import { agentAnswer, agentChunks, agentOnly } from "./cli-agents/reply";
import { messageOf, type Levels } from "./cli-agents/types";
import { compactNow } from "./compaction";
import { untilAborted } from "./compactor";
import { cutByConnection, noteOnline } from "./connection";
import { EnvVars } from "./envVars";
import { compactWhenIdle, notIdle, type IdleChats } from "./idle";
import { appWindow, emit, type Handlers } from "./ipc";
import { serialized } from "./layout";
import { goOnAnswered, keepAsking, keptApproval, stillAsking, stopAsking } from "./keptAsks";
import { notifyWaiting } from "./notify";
import { pluginHandlers, pluginTools } from "./plugins";
import { PluginStore } from "./plugins/store";
import { clearProjectKeys, keyHandlers, projectKeys } from "./projectKeys";
import { projectTrustHandlers } from "./projectTrust";
import { Providers, type ProviderModel } from "./providers";
import { askedOn, askPage, asking, checkPrompt, endedAsStopped, endedByStop, forward, going, isClosing, modelAsked, NotItsModel, onItsModel, outcomeOf, readReply, replies, repliesHeld, saveEnd, saveStop, stopGoing, wasCut, type Going, type ReplyOutcome } from "./replies";
import { ReplyDraft } from "./replyDrafts";
import { mockModel } from "./providers/mock";
import { answerRequest, ask, keptBy, requestApproval, requestLabel } from "./requests";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import { sentenceCase } from "./sentenceCase";
import { shellEnv } from "./shellEnv";
import { providerSignIn } from "./providerSignIn";
import { inputsAfter, needsFollowUp, takeSteers } from "./steering";
import { beginTurn, endTurn, type TurnStart } from "./turnEdits";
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
export { isBusy, isGoing, liveReply, replyingThreads, replyStarts, steeringThreads, stoppingThreads, type ReplyOutcome } from "./replies";

/** A model ID a chat can keep; whether it's offered is up to its provider, so a reply checks, and falls back to the default. */
export const isModel = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length < 300;

/**
 * The user's Stop: the reply ends now, and what it hadn't taken in of what was sent as it went is sent at once (settle),
 * unless `keepSteers` (an edit's): the reply the edit asks for takes it in. Resolves once it's ended (its last save made), as
 * an edit waits for it to before the chat's rewound (edits.ts). Meanwhile it's shown stopping (AppState.stopping).
 */
export async function interrupt(threadId: string, keepSteers = false): Promise<void> {
  const reply = replies.get(threadId);
  // None going, it may be asking what a quit left it asking: that's stopped (keptAsks.ts).
  if (!reply && (await stopAsking(app().store, threadId, { keepSteers, changed: app().onChange }))) return;
  // Stop as the reply ends for a message the user sent (interruptFor): the message stays, and nothing answers it.
  if (reply?.state === "going" && reply.interrupted && !keepSteers) reply.halted = true;
  if (reply?.state !== "asked") {
    const ended = stopGoing(threadId, reply, keepSteers);
    if (reply) app().onChange();
    return ended;
  }
  replies.delete(threadId);
  if (!keepSteers) await saveStop(app().store, threadId);
  app().onChange();
}

/**
 * Asks the page to reply in the chat (its AI SDK Chat calls `reply`), again every 3 s while it hasn't (a window busy closing the
 * last). `model`: going on by itself after a quit, the only one it may reply with (replies.ts onItsModel).
 */
export function replyTo(threadId: string, model?: string): void {
  if (isClosing()) return;
  // Signed out (stopSessions.ts): stopped before it starts, as those going were, for the user's Resume.
  if (repliesHeld()) return void saveStop(app().store, threadId).then(app().onChange, () => {});
  const was = replies.get(threadId);
  // One that's over, settling: it asks for its next itself.
  if (was?.state === "going" && was.over) was.more = true;
  if (was) return;
  // A background agent's: no window shows it, so the app replies itself, as it does a PR review's; one that can't start (no
  // model) has failed, which its parent's told of as any reply's end (agent/agents.ts).
  if (isBackgroundChat(threadId)) return void reply(threadId, false, model).catch(() => ended(threadId, "error"));
  askPage(threadId, () => app().store.thread(threadId), () => emit("chat:reply", threadId), () => app().onChange());
  if (model) askedOn(threadId, model);
}

/** Wait for any write that chose between a message and a steer before the reply changed state. */
const afterPendingWrites = () => serialized(() => Promise.resolve());

/**
 * A reply ended: its steers left waiting, and what of them it took but never sent on, are sent then, all at once, and replied
 * to, however it ended (an edit's stop leaves them for the reply the edit asks for). New inputs without a subsequent
 * answer get one follow-up unless the user stopped the reply. None in an archived chat.
 */
async function settle(threadId: string, reply: Going, from: number): Promise<void> {
  await saveEnd(app().store, threadId, reply);
  await afterPendingWrites();
  // Interrupted for the send-now queue: it goes, the later one waits for the next turn's end. Cut off, what asks for nothing
  // waits for the reply that goes on with it; else it's in the chat now, answered by none (Message.quiet).
  const cut = outcomeOf(reply) === "done" ? "all" : "asking";
  const steered = !reply.keepSteers && ((await takeSteers(threadId, undefined, reply.interrupted ? "interrupted" : cut)).some((m) => !m.quiet) || reply.undelivered);
  const thread = await app().store.thread(threadId).catch(() => null);
  const again = !!thread && !thread.archivedAt && !(await app().store.worktreeArchived(thread.worktreePath).catch(() => true))
    && needsFollowUp(thread, reply, from, steered);
  // Only now is it over: what was sent as it replied asked for at once, so its chat never reads as idle between the two (a
  // board's row of its task would flash Ready and back).
  if (replies.get(threadId) === reply) replies.delete(threadId);
  // Checked last: a Stop can come as it settles.
  if (again && !reply.halted) replyTo(threadId);
}

/**
 * A chat's steers with no reply to take them in (an Undo edit's): sent, and replied to; what asks for nothing waits for the next.
 * One still asking what a quit left it asking keeps them queued for the reply that goes on once it's answered (keptAsks.ts).
 */
export async function sendSteers(threadId: string): Promise<void> {
  if (!replies.has(threadId) && !keptBy().includes(threadId) && (await takeSteers(threadId, undefined, "asking")).length > 0) replyTo(threadId);
}

export async function aiSettings(): Promise<AiSettings> {
  const [{ providers, models }, kept] = await Promise.all([app().providers.list(), saved()]);
  // None picked: asking first, as an install from before does. A new install has Full access saved as it first starts
  // (keepBefore).
  const first = { model: firstModel(models)?.id ?? null, autoApprove: false };
  const latest = defaultsOf(kept, models, first);
  const own = { side: defaultsOf(kept.side ?? {}, models, latest), before: defaultsOf(kept.before ?? kept, models, first) };
  return { providers, models, ...latest, ...own };
}
const settings = aiSettings;

/** Its agent looked for again, now, for a chat whose model isn't there (backOnline.ts). */
export const lookAgainFor = (model: string): Promise<unknown> => app().providers.lookAgain(model.split("/", 1)[0] ?? "");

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
  if (!option || option.off) return null;
  const signal = AbortSignal.timeout(ms);
  const via = await app().providers.agentFor(option);
  // Its usual speed: fast mode's for the user's chats.
  if (via) return (await agentAnswer(via, { system, prompt, signal })).trim() || null;
  const { streamText } = await import("ai");
  const bounds = task ? { maxOutputTokens: 1200, maxRetries: 0 } : {};
  return (await streamText({ model: await languageModel(option, efforts[option.id] ?? null, false), system, prompt, abortSignal: signal, ...bounds }).text).trim() || null;
}

/** A short name for a task by what it asks (a PR bot's, by what it checks): the default model's; null with none, or no answer in time. */
export async function nameTask(text: string, kind: "task" | "bot" = "task"): Promise<string | null> {
  const asked = await quickAsk(kind === "task" ? NAMING : BOT_NAMING, text.slice(0, 4000), 60_000).catch(() => null);
  const line = asked?.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  const name = line.replace(/^["'`*#\s]+|["'`*.\s]+$/g, "").slice(0, 80);
  return (kind !== "task" ? sentenceCase(name) : name) || null;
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
  // A new install's first start, as analytics' first_open has it (main.ts): its new chats have Full access.
  await keepBefore(newInstall() && (await firstRun(store.dir)));
  // Which chats are busy, replying or asked to: how many of a chat's background agents are at work (backgroundChats.ts).
  onBusy(() => [...replies.keys()]);
  // What the last quit left chats asking the user, asked again as it was, before the window asks for any (keptAsks.ts).
  await keepAsking(store, { goOn: (id) => replyTo(id), changed: onChange }).catch((err: unknown) => console.error("Couldn't ask again what chats were asking as Void quit:", err));
  const andSettings = (change: Promise<unknown>) => change.then(() => settings());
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
    // Read behind what asked, which goes on: the page hears once it's known.
    readUsage: async () => void providers.readUsage().catch(() => {}),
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
    // What new tasks start with: a chat's own is its own (setChatSettings).
    setAutoApprove: (on) => andSettings(save(() => ({ autoApprove: on }))),
    answerRequest,
    ...keyHandlers(envVars, keysChanged),
    reply,
    stopReply: interrupt,
    compactChat,
    ownSystemPrompt: async () =>
      systemPrompt({ cwd: "<worktree>", worktreeLabel: "<branch>", project: "<project>", instructions: null, review: null, team: teamPrompt("<project>") }),
  } satisfies Partial<Handlers>;
}

/**
 * The page can still answer a request sent just before the worktree was archived. One still asking the user what a quit left it
 * asking has no reply till they've answered all of it (keptAsks.ts): what's sent meanwhile waits for it, as it would have for
 * the reply that asked.
 */
async function threadForReply(id: string): Promise<Thread | null> {
  await afterPendingWrites();
  const thread = await app().store.need(id);
  if (thread.archivedAt || stillAsking(thread) || (await app().store.worktreeArchived(thread.worktreePath))) return null;
  // A message to it, a reply that failed partway, or Resume after reaching the step limit.
  if (!awaitsReply(thread) && !thread.messages.at(-1)?.ranOut) throw new Error("There's no message to reply to.");
  if (thread.stopped || thread.failed) await update(id, (t) => {
    delete t.stopped;
    delete t.failed;
  });
  return thread;
}

/**
 * Resolves once the reply's streaming; rejects if it can't start (no model, say). Asked by a window's chat, or by the app
 * itself for one no window shows (a PR bot's review: prBotRuns.ts), its chunks sent all the same.
 */
export async function reply(id: string, requested = false, model?: string): Promise<void> {
  if (isClosing()) return;
  if (going(id)) throw new Error("Already replying.");
  // A delayed answer to chat:reply can arrive after Stop withdrew the request.
  if (requested && !replies.has(id)) return emit("ai:chunk", id, null);
  notIdle(id);
  const own = model ?? modelAsked(id);
  const entry: Going = { state: "going", controller: new AbortController(), since: null, take: () => takeSteers(id), undelivered: false, message: null, stopped: false, keepSteers: false, ...(own && { model: own }) };
  replies.set(id, entry);
  noteOnline();
  try {
    const thread = await threadForReply(id);
    checkPrompt(entry);
    if (!thread) {
      replies.delete(id);
      emit("ai:chunk", id, null);
      app().onChange();
      return;
    }
    const draft = (entry.draft = new ReplyDraft(app().store, thread));
    entry.take = inputsAfter(thread);
    // Its files as they are kept as it's prepared, before its agent can change them (its edits count from them).
    const [prepared, from] = await Promise.all([prepare(thread, entry), checkpointed(thread)]);
    if (isClosing()) return;
    entry.since = Date.now();
    app().onChange();
    // It stays replying till settle knows whether another reply follows (asked for there), and only then is it told.
    void run({ ...prepared, start: beginTurn(thread, from) }, draft).finally(() => {
      if (isClosing()) return;
      entry.over = true;
      void settle(id, entry, thread.messages.length).finally(() => {
        app().onChange();
        ended(id, outcomeOf(entry));
      });
    });
  } catch (err) {
    await startFailed(id, entry, err);
  }
}

/**
 * A reply that couldn't start: its chat says why, as one that failed later does; thrown, where there was nothing to reply to. One
 * that was to go on by itself on a model that's gone (NotItsModel): none, no failure said, the chat Interrupted again.
 */
async function startFailed(id: string, entry: Going, err: unknown): Promise<void> {
  if (isClosing()) return;
  if (err instanceof NotItsModel) {
    await entry.draft?.discard();
    replies.delete(id);
    await app().store.update(id, (t) => void (t.stopped = { at: Date.now(), by: "quit" })).catch(() => {});
    emit("ai:chunk", id, null);
    return app().onChange();
  }
  await abandon(entry, err);
  const said = !!entry.draft && wasCut(entry);
  if (said) await saveEnd(app().store, id, entry);
  replies.delete(id);
  if (entry.withdrawn) return emit("ai:chunk", id, null);
  // A new request received during failed startup still gets its own attempt.
  void afterPendingWrites().then(() => sendSteers(id));
  app().onChange();
  if (!said) throw err;
  trackNotStarted(entry.picked, err);
  emit("ai:chunk", id, null);
  ended(id, "error");
}

/** A prompt returned to the composer leaves no failed reply or recovery draft; a Stop, no failure. */
async function abandon(entry: Going, err: unknown) {
  if (!entry.message || entry.withdrawn) await entry.draft?.discard();
  if (!entry.withdrawn && !endedByStop(entry)) entry.failure = messageOf(err);
}

/** A project's environment variables, which its agents' commands get: a preview's server's too, started again from its link. */
export const projectEnv = async (thread: Thread): Promise<Record<string, string>> => (await projectKeys(thread, app().envVars, keysChanged))?.values() ?? {};
export const clearProjectEnv = (projectId: string): Promise<void> => clearProjectKeys(app().envVars, projectId);

/** A background agent's wait in the chat that started it, which is the one the user sees. */
async function requestDestination(thread: Thread) {
  const { store } = app();
  const window = appWindow();
  const shownIn = (thread.role === "background" && thread.parentId && (await store.thread(thread.parentId))) || thread;
  return { requestTarget: { threadId: shownIn.id }, notify: (what: string) => notifyWaiting(window, shownIn.id, shownIn.title, what) };
}

/**
 * Asks the user to allow a tool call (offering "always", for a plugin's), unless asking's off: its reply waits on them meanwhile
 * (Going.asking). One a quit left asking, allowed or not since, goes as they said: run again by the app, or (an agent's own) made
 * again by its agent (keptAsks.ts).
 */
const approval =
  (ctx: ToolContext, entry: Going, always: boolean) =>
  async (toolCallId: string, tool: string, summary: string, plugin?: { action: string; input: string } | { outside: OutsideUse }): Promise<boolean | "always"> => {
    const decided = keptApproval(entry, { id: toolCallId, tool, summary, always }) ?? (autoApprovedIn(await app().store.info(ctx.requestTarget.threadId), await saved().catch(() => ({}))) || undefined);
    if (decided !== undefined) return decided;
    ctx.notify(`${requestLabel({ kind: "approval", tool })}: ${summary}`);
    return asking(entry, requestApproval({ ...ctx.requestTarget, id: toolCallId, tool, summary, ...plugin, ...(always && { always }) }, ctx.signal, app().onChange, ctx.threadId));
  };

/**
 * A reply being made: its chat as it began, its model, its tools' context, how it's going, and what makes its chunks (`told`: what
 * a coding agent's told of the calls a quit left asking, gone on with: keptAsks.ts).
 */
type Turn = { thread: Thread; option: ModelOption; ctx: ToolContext; entry: Going; produce: (told: string[]) => Promise<Produced> };

async function prepare(thread: Thread, entry: Going): Promise<Turn> {
  const { store, envVars, onChange, providers } = app();
  const { option, effort, fast, ...listed } = await modelFor(thread);
  onItsModel(entry, option?.id);
  if (!option) throw new Error(PROVIDER_WANTED.toReply);
  entry.picked = option;
  await providers.need(option);
  const via = await providers.agentFor(option);
  const { id } = thread;
  const { signal } = entry.controller;
  const { requestTarget, notify } = await requestDestination(thread);
  const ctx: ToolContext = {
    threadId: id,
    ends: (entry.ends ??= new Map()),
    requestTarget,
    model: via ? agentOnly(option) : await providerModel(option, effort, fast),
    signal,
    // A PR bot's review asks nobody, and is allowed nothing: what it can do, it does without asking (agent/index.ts allTools).
    approve: async (toolCallId, tool, summary, outside) => !thread.reviewRun && (await approval(ctx, entry, false)(toolCallId, tool, summary, outside && { outside })) !== false,
    ask: (toolCallId, request) => {
      notify(requestLabel(request));
      // Withdrawn as its call's cut too, for what the user sends now (cli-agents/reply.ts appTools).
      return asking(entry, ask({ ...ctx.requestTarget, id: toolCallId, ...request }, ctx.signal, onChange, id));
    },
    native: via ? NO_NATIVE : await nativeTools(option, mockAi),
    plugins: {},
    notify,
    // The user's own, not the app's, a teammate's or another chat's.
    unread: async () => !!(await store.whole(id))?.steers?.some((s) => !s.app && !s.inboxId && !s.viaChat && !s.fromAgent),
    ...(await promptContext(store, thread, { model: option.id })),
    env: await projectKeys(thread, envVars, keysChanged),
    chatModels: modelChoices(listed.models, option.provider),
  };
  // An agent's told its default effort too, where it says one (its own config's might be another), and its word for fast.
  const chat = via && { ...via, effort: effort ?? option.defaultEffort ?? null, fast: fast ? via.fastMode : null };
  // Signed out, as its reply found: looked at now, so it's shown so (disabled, its Sign in in Settings), not minutes from now.
  const failed = (why: string) => void (signedOut(why) && providers.lookAgain(option.provider).catch(() => {}));
  const produce = chat
    ? async (told: string[]) => agentChunks({ thread, ctx, store, via: chat, trusts: await projectTrustHandlers.getProjectTrust(), steers: entry, learned: (levels: Levels) => void providers.learned(chat, levels).catch(() => {}), keep: (session, has) => update(id, (t) => void (t.agentSession = { agent: chat.provider, id: session, ...(has.length > 0 && { has }) })), failed, told })
    : async () => apiChunks({ thread, option, window: await untilAborted(providers.windowOf(option), signal), ctx, store, reply: entry });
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
  await app().providers.need(option);
  const via = await app().providers.agentFor(option);
  if (via) throw new Error(`${via.agent.name} keeps its own conversation's context, so there's nothing to compact here.`);
  const context = await promptContext(app().store, thread, { model: option.id });
  const data = await compactNow({ model: await languageModel(option, effort, fast), system: systemPrompt(context), history: historyOf(thread, context.skills?.list), window: await app().providers.windowOf(option) });
  const message: Message = { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "data-compaction", id: randomUUID(), data }], createdAt: Date.now() };
  const added = await update(id, (t) => {
    t.messages.push(message);
    // Nothing to go on from any more.
    delete t.failed;
  });
  if (!added) throw new Error("Chat not found.");
  app().onChange();
  return message;
}

/**
 * Stream to the page and a recoverable draft. Only the final save changes the conversation, with what its turn changed in its
 * worktree (turnEdits.ts).
 */
async function run({ thread, option, ctx, entry, produce, start }: Turn & { start: TurnStart | null }, draft: ReplyDraft): Promise<void> {
  const send = (chunk: UIMessageChunk | null) => {
    if (!entry.withdrawn || !chunk) emit("ai:chunk", thread.id, chunk);
  };
  const began = Date.now();
  let steps = 0;
  let plugins: Awaited<ReturnType<typeof pluginTools>> | undefined;
  let tokens: Produced["tokens"];
  let error: unknown;
  try {
    checkPrompt(entry);
    // One slow to connect is left out of this reply.
    plugins = await pluginTools(approval(ctx, entry, true), ctx.signal);
    checkPrompt(entry);
    [ctx.plugins, ctx.lookups] = [plugins.tools, plugins.lookups];
    // What a quit left it asking, all answered since: each call that asked goes on with its answer first (keptAsks.ts).
    const { chunks, resumed, usage, carry, idle, tokens: count, cause } = await goOnAnswered(produce, { thread, ctx, store: app().store, entry });
    tokens = count;
    // Stopped, the calls it had going end with it, saying so (each tool's own work stopped by `ctx.signal`: agent/index.ts).
    const [toPage, toMessage] = endedAsStopped(chunks, entry, thread.id).tee();
    const reading = (async () => {
      for await (const message of readReply(toMessage, resumed)) {
        entry.message = message;
        draft.update(message, resumed !== undefined);
      }
    })().catch(() => {});
    const { seen, finishReason, steps: taken, failure } = await forward(toPage, send);
    steps = taken;
    await reading;
    if (isClosing()) return;
    checkPrompt(entry);
    // A Stop's abort is no failure, however early it lands (its agent still starting).
    if (!endedByStop(entry)) entry.failure = failure;
    const { finished, ranOut } = howItEnded(seen, finishReason, steps);
    const kept = await draft.finish({ finished, ranOut, usage: usage?.(), ...(await endTurn(start, seen)) });
    if (!kept) entry.failure ??= noReply(thread, entry.stopped, finishReason);
    // Whole, if it's what the reply failed with: a tool's error comes the same way.
    const whole = cause?.();
    error = whole !== undefined && messageOf(whole) === entry.failure ? whole : entry.failure;
    entry.offline = await cutByConnection(option.id, entry);
    // Its chat's summary begun for the next reply, near its window, before the page hears it's ended (and may send another);
    // and, if it's left idle, its compaction.
    if (!wasCut(entry)) {
      await carry?.().catch(() => {});
      compactWhenIdle(idleChats, thread.id, kept, idle);
    }
  } catch (err) {
    if (isClosing()) return;
    error = err;
    await abandon(entry, err);
  } finally {
    plugins?.release();
    await releaseAttachments(ctx).catch((err: unknown) => console.error("Couldn’t remove temporary attachments", err));
    send(null);
    trackReply(option, { outcome: outcomeOf(entry), steps, began, used: tokens?.(), error });
  }
}
