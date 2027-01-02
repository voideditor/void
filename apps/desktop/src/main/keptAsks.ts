import type { DynamicToolUIPart, ToolSet, ToolUIPart, UIMessage, UIMessageChunk } from "ai";
import { SAID_NO } from "../shared/saidNo";
import type { MessagePermission, OutsideUse, RequestAnswer, Thread, UserRequest } from "../shared/types";
import { createTools, type ToolContext } from "./agent";
import { ASK_TEXT_TOOL, questionsResult } from "./agent/user";
import type { Produced } from "./agent/loop";
import { autoApprovedIn, saved } from "./chatSettings";
import { contentOf } from "./cli-agents/reply";
import { messageOf } from "./cli-agents/types";
import { emit } from "./ipc";
import { asking, goingOnSoon, keptStopping, replies, saveStop, stoppedWords, stopping, type Going } from "./replies";
import { forgetKept, keep, requestApproval, requestLabel } from "./requests";
import { stoppedBefore, type SendEnd } from "./sendAnswer";
import { takeSteers } from "./steering";
import type { Store } from "./store";

// What a reply was asking the user as the app quit (a question, a call to allow, a key, a plugin, a session to start…), kept
// with its chat (Thread.asking, as its draft had it: replyDrafts.ts) and asked again as the app starts, as it was: the chat's
// asking, its orange dot's, never Interrupted, never at work (the user's call, Jan 1: "if something has an orange dot meaning
// there is a question asked of the user, it should NEVER be interruptable"). Answered, its reply goes on with what was said
// (goOnWith), as if it had been said before the quit. The agent's own program went with the quit, so each call that asked is
// run again by the app, its answer given it at once; an agent's own tool's, which only that program could run, is made again by
// the agent, allowed as the user said (Going.allowed).

type Part = UIMessage["parts"][number];
type Call = ToolUIPart | DynamicToolUIPart;
/** A call waiting for its result: one that asked the user, as a quit left it. */
type WaitingCall = Extract<Call, { state: "input-available" }>;
/** How a call ends: with its result, or its error. */
type End = { state: "output-available"; output: unknown } | { state: "output-error"; errorText: string };
/** Where a chat's answers go: the store, its reply asked for once all are in (`goOn`), the page told of each (`changed`). */
type Answering = { store: Store; goOn: (id: string) => void; changed: () => void };

/** Their answers, by request (its call's ID): in memory alone (a key's never written), till the reply that goes on takes them. */
const answers = new Map<string, RequestAnswer>();
/** The chats answered all of it, till their reply goes on with it (goOnWith): a Stop meanwhile stops that too (stopAsking). */
const goingOn = new Set<string>();

/** Whether the chat waits on the user for what a quit left it asking: its reply goes on only once all of it's answered. */
export const stillAsking = (chat: Pick<Thread, "asking">): boolean => !!chat.asking?.some((ask) => !ask.answered);

/** An answer to what a quit left a chat asking, as its call runs again (goOnWith): given once. */
function keptAnswer(id: string): RequestAnswer | undefined {
  const answer = answers.get(id);
  answers.delete(id);
  return answer;
}

/**
 * As the app starts, once its replies are recovered, before its window asks for anything: what each chat was asking, asked again
 * (requests.ts keep). Answers given before the last quit went with it, so what they answered is asked again. Each answer's kept;
 * all of a chat's given, its reply goes on (`goOn`). A chat deleted takes what it asks with it.
 */
export async function keepAsking(store: Store, answering: Omit<Answering, "store">): Promise<void> {
  store.onDelete((chat) => void dropKept(chat));
  for (const chat of await store.threads()) {
    if (!chat.asking?.length) continue;
    const asking = await store.update(chat.id, (t) => {
      // A question answered before it, its call ended with the answer (endAnswered), isn't asked again.
      const open = (t.asking ?? []).filter((ask) => !t.archivedAt && !endedIn(t, ask.request.id));
      if (open.length > 0) t.asking = open.map(({ request }) => ({ request }));
      else delete t.asking;
      // All of it ended as it was answered, the quit coming as its reply was to go on: cut off by it, it goes on as those are
      // (resumeAfterQuit.ts), or waits for Resume, never left with nothing to go on with.
      if (open.length === 0 && !t.archivedAt) t.stopped = { at: Date.now(), by: "quit" };
      return open;
    });
    for (const { request } of asking) keep(request, chat.id, (answer) => void answered({ store, ...answering }, { of: chat.id, id: request.id }, answer));
  }
}

async function answered({ store, goOn, changed }: Answering, { of, id }: { of: string; id: string }, answer: RequestAnswer): Promise<void> {
  answers.set(id, answer);
  try {
    const { asking, ended } = await store.update(of, (t) => {
      const ask = t.asking?.find((a) => a.request.id === id);
      if (ask) ask.answered = true;
      return { asking: t.asking ?? [], ended: !!ask && endAnswered(t, ask.request, answer) };
    });
    if (ended) {
      answers.delete(id);
      emit("chat:saved", of);
    }
    changed();
    if (asking.length === 0 || !asking.every((ask) => ask.answered)) return;
    goingOn.add(of);
    goOn(of);
  } catch (err) {
    console.error("Couldn’t go on with what a chat was asking as Void quit:", err);
  }
}

/** Void's tools that put questions to the user: a call's result is what's answered, nothing else (agent/user.ts questionsResult). */
const QUESTION_CALLS: ReadonlySet<string> = new Set([`tool-${ASK_TEXT_TOOL}`, "tool-ask_user_options"]);

/**
 * What a call a quit left asking ends with as it's answered, nothing else making it: a question's, its answer (agent/user.ts
 * questionsResult); a call not allowed, that; a message not allowed, or put away by one the user sent instead, not sent (as
 * agent/messageChat.ts ends one). One allowed, or a key, ends as its reply goes on, which runs it.
 */
function answeredEnd(request: UserRequest, answer: RequestAnswer): End | null {
  if (request.kind === "questions") return { state: "output-available", output: questionsResult(request, answer) };
  if (request.kind === "message") return answer === true ? null : { state: "output-available", output: messageEnd(request, answer) };
  return request.kind === "approval" && answer !== true && answer !== "always" ? { state: "output-error", errorText: SAID_NO.declined } : null;
}

/** A message to allow, not: declined (Reject), or, put away by one the user sent instead (questionsAtSend's null), not sent. */
function messageEnd({ chatId, title, by, replaces }: MessagePermission, answer: RequestAnswer): SendEnd {
  const to = { id: chatId, title, ...(by !== undefined && { by }) };
  return answer === null ? stoppedBefore(to, replaces)("The user wrote to you instead of answering.") : { ...to, status: "declined" };
}

/**
 * What a quit left a chat asking, answered: its call ended with what that comes to, at once, in the reply that asked (in `t`), as a
 * live reply's is (answeredEnd). The rest of what it asks doesn't hold that up, and a Stop meanwhile leaves it as it ended.
 * Whether it was.
 */
function endAnswered(t: Thread, request: UserRequest, answer: RequestAnswer): boolean {
  const end = answeredEnd(request, answer);
  // A question's, of one of Void's tools that put them (QUESTION_CALLS); a call to allow, whosever it is.
  const asked = (part: Part): part is WaitingCall => waiting(part) && part.toolCallId === request.id && (request.kind !== "questions" || QUESTION_CALLS.has(part.type));
  const reply = end && t.messages.find((m) => m.parts?.some(asked));
  if (!end || !reply?.parts) return false;
  reply.parts = reply.parts.map((part) => (asked(part) ? endedWith(part, end) : part));
  return true;
}

/** A call that waited, ended (`end`). */
const endedWith = (part: WaitingCall, end: End): Part => (end.state === "output-available" ? { ...part, state: end.state, output: end.output } : { ...part, state: end.state, errorText: end.errorText });

/** What a quit left a chat asking, asked no more (its turn stopped, reset or edited away, the chat archived or deleted): by ID, its answers too. */
export function dropKept(chat: Pick<Thread, "id">): string[] {
  const ids = forgetKept(chat.id);
  for (const id of ids) answers.delete(id);
  return ids;
}

/**
 * What a quit left a chat asking, asked no more as it's stopped (its own Stop, its parent's, signing out, an archive, a reset, an
 * edit: ai.ts interrupt), as the reply that asked would have been: gone at once, the chat shown stopping till that's saved
 * (keptStopping), then stopped by whoever stopped it, but for an edit's or a reset's stop (`keepSteers`), whose own change
 * follows. False, it wasn't asking.
 */
export async function stopAsking(store: Store, id: string, { keepSteers, changed }: { keepSteers: boolean; changed: () => void }): Promise<boolean> {
  const asked = new Set(dropKept({ id }));
  if (!goingOn.delete(id) && asked.size === 0) return false;
  keptStopping.add(id);
  changed();
  try {
    // Each call that asked ends as a Stop ends it, saying who stopped it, never left as if it were still going; the Stop saved in
    // the same write, so it's never read as neither asking nor stopped (a background agent's card as done).
    const errorText = stoppedWords(id);
    await store.update(id, (t) => {
      for (const ask of t.asking ?? []) {
        asked.add(ask.request.id);
        answers.delete(ask.request.id);
      }
      delete t.asking;
      for (const m of t.messages) if (m.parts?.some((part) => waiting(part) && asked.has(part.toolCallId))) m.parts = m.parts.map((part) => (waiting(part) && asked.has(part.toolCallId) ? { ...part, state: "output-error", errorText } : part));
      if (!keepSteers) t.stopped = { at: Date.now(), by: stopping.get(id) ?? "you" };
    });
    // What waited for the reply that was to go on (another chat's message, an agent's) in the chat now, as a Stop's end has it.
    if (!keepSteers) await takeSteers(id, undefined, "asking").catch((err: unknown) => console.error("Couldn't take in what waited for a chat that was asking:", err));
  } finally {
    keptStopping.delete(id);
    emit("chat:saved", id);
    changed();
  }
  return true;
}

/**
 * A Stop (ai.ts interrupt) of a chat that waits with no reply going: on the user, for what a quit left it asking (stopAsking), or to
 * go on by itself after a quit (resumeAfterQuit.ts), which it then never does. Its turn ends so, as a reply stopped ends (`ended`:
 * main.ts, its parent told), but for an edit's or a reset's stop (`keepSteers`), whose own change follows. Whether that's all its
 * Stop is: not, with a reply to stop, going, or started meanwhile.
 */
export async function stopWaiting(store: Store, id: string, { keepSteers, changed, ended }: { keepSteers: boolean; changed: () => void; ended: (id: string, outcome: "stopped") => void }): Promise<boolean> {
  const was = replies.get(id);
  // Shown stopping till its Stop's saved (keptStopping), never at work or Interrupted by the quit meanwhile.
  const soon = !was && goingOnSoon.delete(id);
  if (soon) keptStopping.add(id);
  try {
    const asked = await stopAsking(store, id, { keepSteers, changed });
    // Stopped, what waited for it in the chat now, as a Stop's end has it (stopAsking).
    if (soon && !keepSteers) await saveStop(store, id).then(() => takeSteers(id, undefined, "asking").catch((err: unknown) => console.error("Couldn't take in what waited for a chat that was to go on:", err)));
    if ((!asked && !soon) || was?.state === "going" || replies.get(id) !== was) return false;
  } finally {
    if (soon) keptStopping.delete(id);
  }
  replies.delete(id);
  changed();
  if (!keepSteers) ended(id, "stopped");
  return true;
}

/**
 * Asks the user to allow a tool call (offering "always", for a plugin's), unless asking's off: its reply waits on them meanwhile
 * (Going.asking). One a quit left asking, allowed or not since, goes as they said: run again by the app, or (an agent's own) made
 * again by its agent (keptApproval).
 */
export const approvalOf =
  (ctx: ToolContext, entry: Going, always: boolean, { store, onChange }: { store: Store; onChange: () => void }) =>
  async (toolCallId: string, tool: string, summary: string, plugin?: { action: string; input: string } | { outside: OutsideUse }): Promise<boolean | "always"> => {
    const decided = keptApproval(entry, { id: toolCallId, tool, summary, always }) ?? (autoApprovedIn(await store.info(ctx.requestTarget.threadId), await saved().catch(() => ({}))) || undefined);
    if (decided !== undefined) return decided;
    ctx.notify(`${requestLabel({ kind: "approval", tool })}: ${summary}`);
    return asking(entry, requestApproval({ ...ctx.requestTarget, id: toolCallId, tool, summary, ...plugin, ...(always && { always }) }, ctx.signal, onChange, ctx.threadId));
  };

/**
 * An approval decided already (approvalOf): one a quit left asking, answered since, as its call runs again; or, as its reply goes
 * on, an agent's own call the user allowed after the quit, made again (Going.allowed), allowed once.
 */
function keptApproval(entry: Going, { id, tool, summary, always }: { id: string; tool: string; summary: string; always: boolean }): boolean | "always" | undefined {
  const answer = keptAnswer(id);
  const at = answer === undefined ? (entry.allowed?.findIndex((a) => a.tool === tool && a.summary === summary) ?? -1) : -1;
  const kept = at < 0 ? answer : entry.allowed?.splice(at, 1)[0]?.answer;
  if (kept === undefined) return undefined;
  return kept === "always" && always ? "always" : kept === true || kept === "always";
}

/** What the agent's told of each call that asked, gone on with its answer; the chunks that end them in the page's copy of the reply. */
type GoneOn = { told: string[]; chunks: UIMessageChunk[] };

/** How much of a call's result, gone on with, its agent's told in words (cli-agents/prompts.ts answeredAt): it has the rest in its chat. */
const TOLD = 2000;

const isCall = (part: Part): part is Call => part.type.startsWith("tool-") || part.type === "dynamic-tool";
const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> => typeof value === "object" && value !== null && Symbol.asyncIterator in value;

/**
 * A reply's chunks (ai.ts run's `produce`), in a chat whose asks a quit left it with are all answered (Thread.asking): each call
 * that asked gone on with its answer first (goOnWith); its coding agent told what they came to (`told`), the page's copy of the
 * reply going on given their ends after its start.
 */
export async function goOnAnswered(produce: (told: string[]) => Promise<Produced>, { thread, ctx, store, entry }: { thread: Thread; ctx: ToolContext; store: Store; entry: Going }): Promise<Produced> {
  const gone = await goOnWith(thread, ctx, store, entry);
  const made = await produce(gone.told);
  if (gone.chunks.length === 0) return made;
  let started = false;
  const chunks = made.chunks.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      transform(chunk, controller) {
        controller.enqueue(chunk);
        if (started || chunk.type !== "start") return;
        started = true;
        for (const end of gone.chunks) controller.enqueue(end);
      },
    }),
  );
  return { ...made, chunks };
}

/**
 * Each call that asked, run again with its answer (given at once: keptAnswer), its result in the reply that asked, as saved (and in
 * `thread`), its asks gone. An agent's own, which can't run again, says it didn't, and what the user said (allowed, for the
 * agent's call made again: Going.allowed). What its agent's told of each, for one starting afresh (the quit lost its own record's
 * end), and the chunks that show the rest in the reply going on (none, one not going on from that reply).
 */
async function goOnWith(thread: Thread, ctx: ToolContext, store: Store, entry: Going): Promise<GoneOn> {
  const asking = thread.asking ?? [];
  // Stopped as it was set up: its Stop took what it asked away (stopAsking).
  if (asking.length === 0 || ctx.signal.aborted) return { told: [], chunks: [] };
  goingOn.delete(thread.id);
  delete thread.asking;
  await store.update(thread.id, (t) => {
    delete t.asking;
  });
  // Its reply has them now: the page reads the chat as asking no more (its calls that asked running, not waiting with the rest).
  emit("state:changed");
  const at = thread.messages.map((m) => m.role).lastIndexOf("assistant");
  const reply = thread.messages[at];
  const calls = new Map((reply?.parts ?? []).filter(isCall).map((part) => [part.toolCallId, part]));
  // Asked already, and answered (a skip's null): never "not shown" for a message sent since (agent/user.ts), the answer given at once.
  const ask: ToolContext["ask"] = async (id, request) => {
    const kept = keptAnswer(id);
    return kept === undefined ? ctx.ask(id, request) : kept;
  };
  const tools = createTools({ ...ctx, unread: async () => false, ask }, store);
  const told: string[] = [];
  const ends = new Map<string, End>();
  for (const { request } of asking) {
    const call = calls.get(request.id);
    const { end, said } = await goOnOne(request, call, { tools, signal: ctx.signal, entry });
    told.push(said);
    if (end && call?.state === "input-available") ends.set(call.toolCallId, end);
  }
  return { told, chunks: await saveEnds(thread, store, { at, ends }) };
}

/**
 * One call that asked, gone on with its answer: run again (the app's tool's), or (an agent's own) to be made again; one ended with
 * its answer already (endAnswered), as it is. How it ends, and that in words for its agent.
 */
async function goOnOne(request: UserRequest, call: Call | undefined, { tools, signal, entry }: { tools: ToolSet; signal: AbortSignal; entry: Going }): Promise<{ end?: End; said: string }> {
  const name = call?.type.startsWith("tool-") ? call.type.slice("tool-".length) : null;
  const tool = name === null ? undefined : tools[name];
  const what = name ?? (request.kind === "approval" ? `${request.tool}: ${request.summary}` : requestLabel(request));
  if (call?.state === "output-available") return { said: `- ${what}${await wordsOf(tool, call, call.output)}` };
  const { end, said } = call?.state === "input-available" && tool?.execute ? await runAgain(tool, call, signal) : ownCall(request, entry);
  return { end, said: `- ${what}${said}` };
}

/** Whether the call that asked `id` has ended in the chat (endAnswered). */
const endedIn = (t: Pick<Thread, "messages">, id: string) => t.messages.some((m) => m.parts?.some((part) => isCall(part) && part.toolCallId === id && part.state !== "input-available"));

/** Whether what a quit left a chat asking is still asked: some of it not ended as it was answered (endAnswered), or it goes on (keepAsking). */
export const asksOpen = (chat: Pick<Thread, "asking" | "messages">): boolean => !!chat.asking?.some((ask) => !endedIn(chat, ask.request.id));

const waiting = (part: Part): part is WaitingCall => isCall(part) && part.state === "input-available";

/** The calls gone on with, ended in the reply that asked, as saved and in `thread`: the page told. Going on in that reply (its last), their chunks. */
async function saveEnds(thread: Thread, store: Store, { at, ends }: { at: number; ends: Map<string, End> }): Promise<UIMessageChunk[]> {
  const reply = thread.messages[at];
  if (!reply || ends.size === 0) return [];
  const ended = (part: Part): Part => {
    const end = waiting(part) ? ends.get(part.toolCallId) : undefined;
    return end && waiting(part) ? endedWith(part, end) : part;
  };
  thread.messages[at] = { ...reply, parts: (reply.parts ?? []).map(ended) };
  await store.update(thread.id, (t) => {
    const saved = t.messages.find((m) => m.id === reply.id);
    if (saved?.parts) saved.parts = saved.parts.map(ended);
  });
  emit("chat:saved", thread.id);
  if (at !== thread.messages.length - 1) return [];
  const dynamic = new Set((reply.parts ?? []).filter(isCall).flatMap((part) => (part.type === "dynamic-tool" ? [part.toolCallId] : [])));
  return [...ends].map(([toolCallId, end]): UIMessageChunk => {
    const more = dynamic.has(toolCallId) ? { dynamic: true } : {};
    return end.state === "output-available" ? { type: "tool-output-available", toolCallId, output: end.output, ...more } : { type: "tool-output-error", toolCallId, errorText: end.errorText, ...more };
  });
}

/** One of the app's tools' calls, run again as it was made: its answer's given it at once. How it ends, and that in words. */
async function runAgain(tool: ToolSet[string], call: Call, signal: AbortSignal): Promise<{ end: End; said: string }> {
  const { toolCallId, input } = call;
  try {
    let output: unknown = await tool.execute?.(input, { toolCallId, messages: [], abortSignal: signal, context: {} });
    if (isAsyncIterable(output)) for await (const piece of output) output = piece;
    return { end: { state: "output-available", output }, said: await wordsOf(tool, call, output) };
  } catch (error) {
    const errorText = messageOf(error);
    return { end: { state: "output-error", errorText }, said: ` failed: ${errorText}` };
  }
}

/** A call's result, `output`, as its agent's told it, in words (TOLD of them at most, its tool's own: contentOf). */
async function wordsOf(tool: ToolSet[string] | undefined, { toolCallId, input }: Call, output: unknown): Promise<string> {
  const content = tool ? await contentOf(tool, { toolCallId, input, output }).catch(() => []) : [];
  const words = content.map((c) => (c.type === "text" ? c.text : "[an image]")).join("\n");
  return `: ${words.slice(0, TOLD)}${words.length > TOLD ? "…" : ""}`;
}

/** A call cut off by the app's quit that only its agent's own program could have gone on with: it opens to Stopped (saidNo). */
const NOT_RUN = SAID_NO.quit;

/**
 * What a quit left asking that the app can't run again: a call of an agent's own tool to allow (only its program could run it),
 * or one the reply had no record of. It ends saying it didn't run (or, not allowed, that it wasn't); its agent's told what the
 * user said, and, allowed, that its call made again won't be asked again (Going.allowed).
 */
function ownCall(request: UserRequest, entry: Going): { end: End; said: string } {
  const answer = keptAnswer(request.id);
  if (request.kind !== "approval") {
    const given = request.kind === "questions" && typeof answer === "object" && answer !== null && !("value" in answer) ? ` ${JSON.stringify(answer)}` : "";
    return { end: { state: "output-error", errorText: NOT_RUN }, said: `: the user answered${given} after Void restarted, but the call didn't finish. Make it again if you still need it.` };
  }
  if (answer !== true && answer !== "always") return { end: { state: "output-error", errorText: SAID_NO.declined }, said: ": the user didn't allow it." };
  (entry.allowed ??= []).push({ tool: request.tool, summary: request.summary, answer });
  return { end: { state: "output-error", errorText: NOT_RUN }, said: ": the user allowed it, but it didn't run. Make the call again if you still need it: it won't be asked again." };
}
