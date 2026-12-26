import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { FileUIPart, ToolSet, UIMessage, UIMessageChunk } from "ai";
import { inlineImage } from "../../shared/attachmentTypes";
import { savedLog } from "../../shared/messages";
import type { Message, ModelOption, ProjectSkill, Thread } from "../../shared/types";
import { createTools, systemPrompt, type ToolContext } from "../agent";
import { modelParts, type Produced, type Steered } from "../agent/loop";
import { NO_IMAGE } from "../agent/stream";
import { oneAtATime } from "../layout";
import type { AgentModelOf, ProviderModel } from "../providers";
import { shellEnv } from "../shellEnv";
import { takingInput } from "../replies";
import { worktreeChanged } from "../status";
import type { Store } from "../store";
import { serve, type McpContent, type Tool } from "./bridge";
import { messageOf, StuckConversation, type AgentEvent, type AgentPrompt, type AgentTurn, type CutIn, type Levels, type PromptPart, type TakeInput } from "./types";

/**
 * A reply from an agent's model: one of its turns, its words and tool calls written as the chunks a reply from an API
 * key's model is (so the windows draw it, and it's saved, the same way). The app's tools go to it as an MCP server, each
 * call written as the app's own loop writes it; the agent's own tools (an ACP agent's, which can't be turned off), as
 * calls of tools of its own.
 */

type AppTool = ToolSet[string];
type ModelOutput = Awaited<ReturnType<NonNullable<AppTool["toModelOutput"]>>>;
type OutputPart = Extract<ModelOutput, { type: "content" }>["value"][number];

/**
 * The agent a chat's replies come from, its model, the effort picked for it, its word for fast mode with that on (null:
 * its usual speed), what its turns learn of its levels (`learned`), and the user's environment.
 */
type ChatAgent = AgentModelOf & Pick<AgentTurn, "effort" | "fast" | "learned" | "env">;
/** `steers`: a chat's turn's steering, which takes in what the user sent as it went (steering.ts); none for a subagent's. `skills`: its project's, for a message that calls one. */
type AgentReply = Omit<AgentTurn, "mcp" | "emit" | "model" | "steerable" | "ending"> & ChatAgent & { tools: AppTools; write: (chunk: UIMessageChunk) => void; keepPartial: (session: string) => Promise<void>; steers?: Steered | undefined; skills?: ProjectSkill[] | undefined };

/** A tool's description: its own, or (one made from the chat's context) what it gives with none. */
function describe(tool: AppTool): string {
  try {
    return typeof tool.description === "function" ? tool.description({ context: {} }) : (tool.description ?? "");
  } catch {
    return "";
  }
}

/** A part's data, where it has it (not a URL, or a provider's file). */
function dataOf(part: OutputPart) {
  if (!("data" in part)) return null;
  if (typeof part.data === "string") return part.data;
  return part.data.type === "data" ? part.data.data : null;
}

/** A part of a tool's output, as MCP content: its text, an image as itself, else a line saying what it is. */
function contentPart(part: OutputPart): McpContent {
  if (part.type === "text") return { type: "text", text: part.text };
  const data = dataOf(part);
  const mediaType = "mediaType" in part ? part.mediaType : undefined;
  if (mediaType?.startsWith("image/") && typeof data === "string") return { type: "image", data, mimeType: mediaType };
  return { type: "text", text: data === null ? "[a file]" : `[a ${mediaType ?? "file"}]` };
}

/** A call's output, as the agent gets it: as the tool has the model get it (its images too), else as text. */
async function contentOf(tool: AppTool, call: { toolCallId: string; input: unknown; output: unknown }): Promise<McpContent[]> {
  if (!tool.toModelOutput) return [{ type: "text", text: typeof call.output === "string" ? call.output : JSON.stringify(call.output ?? null) }];
  const shaped = await tool.toModelOutput(call);
  if (shaped.type === "text" || shaped.type === "error-text") return [{ type: "text", text: shaped.value }];
  if (shaped.type === "content") return shaped.value.map(contentPart);
  return [{ type: "text", text: JSON.stringify("value" in shaped ? shaped.value : null) }];
}

const isAsyncIterable = (value: unknown): value is AsyncIterable<unknown> => typeof value === "object" && value !== null && Symbol.asyncIterator in value;

/**
 * A chat's tools, and what a call of theirs ends by (`now`): its reply's stop, or what the agent's doing being cut for what the user
 * sends now (`cut`), the calls after it as ever.
 */
type AppTools = { now: () => { tools: ToolSet; signal: AbortSignal }; cut: () => void };

function appTools(ctx: ToolContext, store: Store): AppTools {
  const stopped = ctx.signal;
  // What a call stops by is the context's as its tools are made (agent/index.ts stoppable), so those after a cut are made again.
  const made = () => {
    const step = new AbortController();
    const signal = AbortSignal.any([stopped, step.signal]);
    ctx.signal = signal;
    return { step, signal, tools: createTools(ctx, store) };
  };
  let last = made();
  return {
    now: () => last,
    cut: () => {
      const { step } = last;
      last = made();
      step.abort();
    },
  };
}

/**
 * The app's tools, as an MCP server's: each call written as the app's loop writes it, then run as it runs it; as each ends,
 * before the agent has its result, what the user sent meanwhile (`steer`).
 */
async function mcpTools(tools: AppTools, at: { write: (chunk: UIMessageChunk) => void; closeText: () => void; steer: () => Promise<void> }): Promise<Map<string, Tool>> {
  const { asSchema } = await import("ai");
  const served = new Map<string, Tool>();
  for (const [name, tool] of Object.entries(tools.now().tools)) {
    if (!tool.execute) continue;
    const schema = asSchema(tool.inputSchema);
    const jsonSchema: unknown = await schema.jsonSchema;
    served.set(name, {
      description: describe(tool),
      inputSchema: typeof jsonSchema === "object" && jsonSchema !== null ? jsonSchema : {},
      call: async (args) => {
        const toolCallId = randomUUID();
        at.closeText();
        const call = { toolCallId, toolName: name, ...(tool.title && { title: tool.title }) };
        const checked = schema.validate ? await schema.validate(args) : { success: true as const, value: args };
        if (!checked.success) {
          at.write({ type: "tool-input-error", ...call, input: args, errorText: checked.error.message });
          throw new Error(`Invalid input for ${name}: ${checked.error.message}`);
        }
        const input: unknown = checked.value;
        at.write({ type: "tool-input-available", ...call, input });
        try {
          const now = tools.now();
          let output: unknown = await now.tools[name]?.execute?.(input, { toolCallId, messages: [], abortSignal: now.signal, context: {} });
          // A tool that streams its output gives its last.
          if (isAsyncIterable(output)) for await (const part of output) output = part;
          at.write({ type: "tool-output-available", toolCallId, output });
          const content = await contentOf(tool, { toolCallId, input, output });
          await at.steer();
          return content;
        } catch (error) {
          at.write({ type: "tool-output-error", toolCallId, errorText: messageOf(error) });
          await at.steer();
          throw error;
        }
      },
    });
  }
  return served;
}

/** Queue saves and concurrent tools may both request delivery. Keep batches in order, including the handoff at turn end. */
function delivery({ steers, signal, skills, tools, unfinished }: Pick<AgentReply, "steers" | "signal" | "skills" | "tools"> & { unfinished: () => string }, accepted: (message: Message) => void) {
  const serialize = oneAtATime();
  let take: TakeInput | null = null;
  const steer = () => serialize(async () => {
    const send = take;
    if (!send || !steers || signal.aborted || steers.undelivered) return;
    for (const message of await steers.take()) {
      const prompt = promptOf(modelParts(message, inlineImage, skills));
      const result = await send(prompt, { id: message.id, place: () => accepted(message) }).catch(() => false);
      // One that asks for nothing is in the chat now, for its next turn: no follow-up for it.
      if (!result && message.quiet) continue;
      if (!result) {
        // Leave the entire unacknowledged suffix together after the reply (weave), for one follow-up.
        steers.undelivered = true;
        return;
      }
      if (result === true) accepted(message);
    }
  });
  /**
   * What's sent now, all of it one prompt, told what it cuts off (`unfinished`), as a next turn's is; each message placed as its
   * own. Whether the agent's answering it: if not, it's saved with the chat by now, for its follow-up.
   */
  const cutWith = (cutIn: CutIn) => serialize(async () => {
    if (!steers || signal.aborted || steers.undelivered) return false;
    const messages = await steers.take();
    if (messages.length === 0) return true;
    const prompt = promptOf([...cutOffAt(unfinished()), ...messages.flatMap((message) => modelParts(message, inlineImage, skills))]);
    // The calls under way end once, by the time the agent's on to the prompt: those it makes after are the prompt's.
    let cutting = true;
    const cut = () => {
      if (cutting) tools.cut();
      cutting = false;
    };
    const placed = () => {
      cut();
      messages.splice(0).forEach(accepted);
    };
    const given = await cutIn(prompt, { cut, placed }).catch(() => false);
    steers.undelivered = !given;
    return given;
  });
  const steerable: NonNullable<AgentTurn["steerable"]> = (given, when, cutIn) => {
    take = given;
    if (!steers) return;
    if (cutIn) steers.cutIn = () => cutWith(cutIn);
    if (!given) return;
    // Its way in said: the user's messages go into it (queues.ts flushNow), never stopping it.
    takingInput(steers, true);
    if (when !== "immediate") return;
    steers.onQueued = () => void steer().catch((err: unknown) => console.error("Couldn't deliver queued messages", err));
    steers.onQueued(); // Include messages saved while the agent was starting.
  };
  const finish = () => {
    if (steers) {
      delete steers.onQueued;
      delete steers.cutIn;
      takingInput(steers, false);
    }
    take = null;
    return serialize(async () => {});
  };
  return { steer, steerable, finish };
}

/** One of the agent's turns, written as chunks: its conversation's session, to go on with. */
async function agentReply({ agent, found, tools, write, keepPartial, steers, skills, ...turn }: AgentReply): Promise<{ session: string | null }> {
  let session = turn.session;
  let text: string | null = null;
  /** What it's said so far in the text it's writing. */
  let writing = "";
  const closeText = (discard = false) => {
    if (text) write({ type: "text-end", id: text, ...(discard && { providerMetadata: { void: { discarded: true } } }) });
    text = null;
    writing = "";
  };
  const { steer, steerable, finish } = delivery({ steers, signal: turn.signal, skills, tools, unfinished: () => writing }, (message) => {
    closeText();
    write({ type: "steering-message", id: message.id, parts: (message.parts ?? [{ type: "text", text: message.text }]).filter((part) => part.type === "text" || part.type === "file") });
  });
  /** The calls of the agent's own tools under way: the app's own write their calls themselves (mcpTools). */
  const own = new Set<string>();
  /** The agent's compaction's part: Compacting while it's going, then Compacted, in its place (docs/design.md, Compacted). */
  let compaction: { id: string; going: boolean } | null = null;
  const compacted = (state: "started" | "made" | "dropped", summary?: string) => {
    if (state === "started") {
      if (compaction?.going) return;
      closeText();
      compaction = { id: randomUUID(), going: true };
      return write({ type: "data-compaction", id: compaction.id, data: { compacting: true } });
    }
    if (state === "dropped") {
      if (compaction?.going) write({ type: "data-compaction", id: compaction.id, data: {} });
      compaction = null;
      return;
    }
    // Made: in the place of the one going, or of the one just made (its summary, said after it), or new.
    if (!compaction) closeText();
    compaction = { id: compaction?.id ?? randomUUID(), going: false };
    return write({ type: "data-compaction", id: compaction.id, data: { compacted: true, ...(summary && { summary }) } });
  };
  /** One of its own calls ended; or, its turn stopped, left to end as every call going then does, saying who stopped it (replies.ts endedAsStopped). */
  const ended = ({ id, output, error }: Extract<AgentEvent, { type: "tool-end" }>) => {
    if (!own.delete(id) || turn.signal.aborted) return;
    write(error ? { type: "tool-output-error", toolCallId: id, errorText: (typeof output === "string" && output) || "Failed.", dynamic: true } : { type: "tool-output-available", toolCallId: id, output, dynamic: true });
  };
  const emit = (event: AgentEvent) => {
    // A stopped turn says no more, whatever its agent: a line it streams as it winds down (on a call the stop ended, say) isn't
    // kept.
    if (turn.signal.aborted && (event.type === "text" || event.type === "tool-start")) return;
    switch (event.type) {
      case "session":
        session = event.id;
        return;
      case "text":
        if (!event.delta) return;
        if (!text) {
          text = randomUUID();
          write({ type: "text-start", id: text });
        }
        writing += event.delta;
        return write({ type: "text-delta", id: text, delta: event.delta });
      case "text-end":
        return closeText(event.discard);
      case "tool-start":
        if (event.server === "void") return;
        closeText();
        own.add(event.id);
        return write({ type: "tool-input-available", toolCallId: event.id, toolName: event.server ? `${event.server}: ${event.name}` : event.name, input: event.input ?? {}, dynamic: true });
      case "tool-end":
        return ended(event);
      case "compaction":
        return compacted(event.state, event.summary);
    }
  };
  const served = await serve(await mcpTools(tools, { write, closeText, steer }), turn.signal);
  write({ type: "start-step" });
  try {
    await agent.run(found, { ...turn, mcp: served.mcp, emit, steerable, ending: steer });
  } catch (error) {
    if (session && session !== turn.session) await keepPartial(session).catch(() => {});
    throw error;
  } finally {
    await finish();
    closeText();
    compacted("dropped");
    if (!turn.signal.aborted) for (const id of own) write({ type: "tool-output-error", toolCallId: id, errorText: "It didn't finish.", dynamic: true });
    write({ type: "finish-step" });
    served.stop();
  }
  return { session };
}

/** Where an agent works for a chat with no folder. */
function noFolder(): string {
  const dir = path.join(os.tmpdir(), "void-no-folder");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A coding agent's model, never called (its replies are its turns), as a chat's tools need one. */
export function agentOnly(option: ModelOption): ProviderModel {
  const refuse = () => Promise.reject(new Error(`${option.label} runs as its own program.`));
  return { specificationVersion: "v3", provider: option.provider, modelId: option.id, supportedUrls: {}, doGenerate: refuse, doStream: refuse };
}

/** A coding agent's short answer: a turn of its own with no tools, not kept. */
export async function agentAnswer({ agent, found, model }: AgentModelOf, ask: { system: string; prompt: string; signal: AbortSignal }): Promise<string> {
  const complete: string[] = [];
  let said = "";
  const emit = (event: AgentEvent) => {
    if (event.type === "text") said += event.delta;
    if (event.type === "text-end") {
      if (said && !event.discard) complete.push(said);
      said = "";
    }
  };
  // Words that start with a / (a session's, to be named) on a line of their own: never a command of the agent's (Claude Code's).
  const prompt = ask.prompt.replace(/^\//, "\n/");
  await agent.run(found, { cwd: noFolder(), model, effort: null, fast: null, session: null, ...ask, prompt, mcp: null, ephemeral: true, env: await shellEnv(), approve: async () => false, emit });
  return [...complete, said].filter(Boolean).join("\n\n");
}

/**
 * A chat's reply from a coding agent: one of its turns, with the chat's system prompt and tools (its background agents chats of
 * their own, agent/agents.ts); its conversation's kept with the chat (`keep`), and the next goes on with it. After a reply that
 * failed partway, it goes on in that one (`resumed`), as an API key's model does (agent/loop.ts). `failed` hears why one did.
 */
export async function agentChunks(turn: { thread: Thread; ctx: ToolContext; store: Store; via: AgentModelOf & Pick<AgentTurn, "effort" | "fast">; steers: Steered; learned: (levels: Levels) => void; keep: (session: string) => Promise<unknown>; failed: (why: string) => void }): Promise<Produced> {
  const { thread, ctx, store, via, steers, learned, keep, failed } = turn;
  const chat: ChatAgent = { ...via, learned, env: await shellEnv() };
  // The reply's own, not a call's (appTools).
  const { signal } = ctx;
  const tools = appTools(ctx, store);
  // An account's conversations are its own, in its folder: put on another, the chat starts one there, told what's been said.
  const session = thread.agentSession?.agent === via.provider ? thread.agentSession.id : null;
  const resumed = savedLog(thread.messages.slice(-1)).find((m) => m.role === "assistant");
  const chunks = new ReadableStream<UIMessageChunk>({
    start: async (controller) => {
      let partial = false;
      const write = (chunk: UIMessageChunk) => controller.enqueue(chunk);
      write({ type: "start", messageId: resumed?.id ?? randomUUID(), messageMetadata: { from: thread.messages.length, ...(resumed && { resumes: true }) } });
      /** In the agent's conversation `from`, or (none) a new one, told what's been said. */
      const reply = (from: string | null) =>
        agentReply({
          ...chat,
          session: from,
          prompt: agentPrompt(thread, from !== null, ctx.skills?.list),
          system: systemPrompt(ctx),
          cwd: ctx.cwd ?? noFolder(),
          tools,
          steers,
          skills: ctx.skills?.list,
          ephemeral: false,
          signal,
          // Native tools receive an approval decision. Void's own tools handle their commands separately.
          approve: ({ id, tool, summary }) => ctx.approve(id ?? randomUUID(), tool, summary).catch(() => false),
          // Keep Cursor's new session only if there's a partial reply for Retry to continue.
          keepPartial: async (id) => {
            if (partial && via.agent.id === "cursor-agent") await keep(id);
          },
          write: (chunk) => {
            if (chunk.type === "text-delta" || "toolCallId" in chunk) partial = true;
            if (chunk.type === "tool-output-available" && ctx.cwd) worktreeChanged(ctx.cwd);
            write(chunk);
          },
        });
      try {
        const done = await reply(session).catch((error: unknown) => {
          if (!session || signal.aborted || !(error instanceof StuckConversation)) throw error;
          return reply(null);
        });
        if (done.session) await keep(done.session);
        write({ type: "finish", finishReason: signal.aborted ? "other" : "stop" });
      } catch (error) {
        failed(messageOf(error));
        write({ type: "error", errorText: messageOf(error) });
      }
      controller.close();
    },
  });
  return { chunks, resumed };
}

/** Only the local copies made by attachments.ts. Never ask an agent to fetch a URL or reopen a local file. */
function imageOf(file: FileUIPart): PromptPart | null {
  const { mediaType, url } = file;
  if (!inlineImage(mediaType)) return null;
  const prefix = `data:${mediaType};base64,`;
  if (!url.startsWith(prefix) || url.length === prefix.length) return null;
  return { type: "image", mimeType: mediaType, data: url.slice(prefix.length) };
}

/** Keep an image in its place among the messages, joining adjacent text as in a text-only prompt. */
function promptOf(parts: UIMessage["parts"]): AgentPrompt {
  const blocks: PromptPart[] = [];
  for (const part of parts) {
    if (part.type !== "file" && part.type !== "text") continue;
    const image = part.type === "file" && imageOf(part);
    if (image) {
      blocks.push(image);
      continue;
    }
    const text = part.type === "file" ? NO_IMAGE : part.text;
    if (!text) continue;
    const last = blocks.at(-1);
    if (last?.type === "text") last.text += "\n\n" + text;
    else blocks.push({ type: "text", text });
  }
  if (!blocks.length) return "";
  return blocks.length === 1 && blocks[0]?.type === "text" ? blocks[0].text : blocks;
}

type ReplyPart = UIMessage["parts"][number];

/** A plan's steps, a line each with how far it's got. */
function planSteps(input: unknown): string {
  const todos = typeof input === "object" && input !== null && "todos" in input && Array.isArray(input.todos) ? (input.todos as unknown[]) : [];
  return todos.flatMap((t) => (typeof t === "object" && t !== null && "content" in t && typeof t.content === "string" ? [`\n- ${t.content} (${"status" in t && typeof t.status === "string" ? t.status : "pending"})`] : [])).join("");
}

/**
 * A part of a reply, as its agent's told of it: its words, or its tool call's name; the chat's latest plan (`plan`) with its
 * steps, so a conversation started afresh still has it (the user's call, Dec 23: "ai in new turn can see prior plan checklist").
 */
function replyWords(part: ReplyPart, plan?: ReplyPart): string[] {
  if (part.type === "text") return [part.text];
  return "toolCallId" in part ? [`[${part.type.replace(/^tool-/, "")}]${part === plan && "input" in part ? planSteps(part.input) : ""}`] : [];
}

/** The transcript quoted when starting afresh stays text-only. Don't send every old screenshot again. */
const wordsOf = (message: Message) =>
  modelParts(message, inlineImage)
    .flatMap((part) => {
      if (part.type === "file") return [NO_IMAGE];
      return part.type === "text" ? [part.text] : [];
    })
    .filter(Boolean)
    .join("\n\n");

/** An agent's turn's prompt: the user's messages since its last reply; with a new conversation, the chat so far quoted before them. */
/** How much of a reply cut off partway its next turn's told, its end. */
const CUT_OFF_SHOWN = 4000;

/**
 * Its last reply, cut off partway (stopped, or interrupted for the user's message), as the user saw it: an agent's own record
 * can lose what it had written as it was stopped (some agents' do), and it'd then answer as if it hadn't (the user's call, Dec 23:
 * "fix it at its core"). Told every agent alike, whatever its own record has.
 */
function cutOff(reply: Message | undefined): UIMessage["parts"] {
  if (reply?.role !== "assistant" || reply.finished || reply.ranOut) return [];
  return cutOffAt((reply.parts ?? []).flatMap((p) => replyWords(p)).join("\n").trim() || reply.text.trim());
}

/** A reply cut off as it had said `words`; none, nothing to tell. */
const cutOffAt = (words: string): UIMessage["parts"] =>
  words.trim() ? [{ type: "text", text: `<your-reply-cut-off>\nYour last reply was cut off partway. What the user saw of it:\n${words.trim().slice(-CUT_OFF_SHOWN)}\n</your-reply-cut-off>` }] : [];

function agentPrompt(thread: Thread, goingOn: boolean, skills?: ProjectSkill[]): AgentPrompt {
  const lastReply = thread.messages.map((m) => m.role).lastIndexOf("assistant");
  // A resumed turn can also start a new CLI session.
  const now = thread.messages.at(-1)?.role === "assistant"
    ? [{ type: "text" as const, text: "Go on from where you stopped." }]
    : thread.messages.slice(lastReply + 1).flatMap((m) => (m.role === "user" ? modelParts(m, inlineImage, skills) : []));
  const before = thread.messages.slice(0, lastReply + 1);
  if (goingOn) return promptOf([...cutOff(thread.messages[lastReply]), ...now]);
  if (before.length === 0) return promptOf(now);
  const plan = before.flatMap((m) => (m.role === "assistant" ? (m.parts ?? []) : [])).filter((p) => p.type === "tool-todo_write").at(-1);
  const said = before.map((m) => (m.role === "user" ? `User: ${wordsOf(m)}` : `You: ${(m.parts ?? []).flatMap((p) => replyWords(p, plan)).join("\n") || m.text}`));
  return promptOf([{ type: "text", text: `<conversation-so-far>\n${said.join("\n\n")}\n</conversation-so-far>` }, ...now]);
}
