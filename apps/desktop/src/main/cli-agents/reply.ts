import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolSet, UIMessage, UIMessageChunk } from "ai";
import type { Message, ModelOption, Thread } from "../../shared/types";
import { createTools, followUp, memoryText, subagentContext, subagentSystem, subagentTools, systemPrompt, type SubagentAsk, type ToolContext } from "../agent";
import { fileAsText, type Produced, type Steered } from "../agent/loop";
import { NO_IMAGE } from "../agent/stream";
import type { AgentModelOf, ProviderModel } from "../providers";
import { shellEnv } from "../shellEnv";
import { clip, type SubagentRunning } from "../tasks";
import { linesOf } from "../transcript";
import { worktreeChanged } from "../status";
import type { Store } from "../store";
import { serve, type McpContent, type Tool } from "./bridge";
import { messageOf, type AgentEvent, type AgentTurn, type Levels } from "./types";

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
/** `steers`: a chat's turn's steering, which takes in what the user sent as it went (steering.ts); none for a subagent's. */
type AgentReply = Omit<AgentTurn, "mcp" | "emit" | "model" | "steerable"> & ChatAgent & { tools: ToolSet; write: (chunk: UIMessageChunk) => void; steers?: Steered };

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
 * The app's tools, as an MCP server's: each call written as the app's loop writes it, then run as it runs it; as each ends,
 * before the agent has its result, what the user sent meanwhile (`steer`).
 */
async function mcpTools(tools: ToolSet, at: { write: (chunk: UIMessageChunk) => void; closeText: () => void; steer: () => Promise<void> }): Promise<Map<string, Tool>> {
  const { asSchema } = await import("ai");
  const served = new Map<string, Tool>();
  for (const [name, tool] of Object.entries(tools)) {
    const execute = tool.execute;
    if (!execute) continue;
    const schema = asSchema(tool.inputSchema);
    const jsonSchema: unknown = await schema.jsonSchema;
    served.set(name, {
      description: describe(tool),
      inputSchema: typeof jsonSchema === "object" && jsonSchema !== null ? jsonSchema : {},
      call: async (args, signal) => {
        const toolCallId = randomUUID();
        at.closeText();
        const checked = schema.validate ? await schema.validate(args) : { success: true as const, value: args };
        if (!checked.success) {
          at.write({ type: "tool-input-error", toolCallId, toolName: name, input: args, errorText: checked.error.message });
          throw new Error(`Invalid input for ${name}: ${checked.error.message}`);
        }
        const input: unknown = checked.value;
        at.write({ type: "tool-input-available", toolCallId, toolName: name, input });
        try {
          let output: unknown = await execute(input, { toolCallId, messages: [], abortSignal: signal, context: {} });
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

/** One of the agent's turns, written as chunks: its conversation's session, to go on with. */
async function agentReply({ agent, found, tools, write, steers, ...turn }: AgentReply): Promise<{ session: string | null }> {
  let session = turn.session;
  let text: string | null = null;
  const closeText = () => {
    if (text) write({ type: "text-end", id: text });
    text = null;
  };
  /** Gives the agent the user's words mid-turn, where it takes them (`steerable`): whether it did. */
  let take: ((text: string) => Promise<boolean>) | null = null;
  /**
   * What the user sent as it went, taken in as a call ends: each the agent's, then where it went in (a steering message); one
   * the turn ended before it had, replied to as the reply ends (Steered's `undelivered`).
   */
  const steer = async () => {
    // Stopped, what's waiting is sent as the reply ends (ai.ts settle).
    if (!take || !steers || turn.signal.aborted) return;
    for (const message of await steers.take()) {
      if (!(await take(wordsOf(message)).catch(() => false))) {
        steers.undelivered = true;
        continue;
      }
      closeText();
      write({ type: "steering-message", id: message.id, parts: (message.parts ?? [{ type: "text", text: message.text }]).filter((part) => part.type === "text" || part.type === "file") });
    }
  };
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
  const emit = (event: AgentEvent) => {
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
        return write({ type: "text-delta", id: text, delta: event.delta });
      case "tool-start":
        if (event.server === "void") return;
        closeText();
        own.add(event.id);
        return write({ type: "tool-input-available", toolCallId: event.id, toolName: event.server ? `${event.server}: ${event.name}` : event.name, input: event.input ?? {}, dynamic: true });
      case "tool-end":
        if (!own.delete(event.id)) return;
        return write(event.error ? { type: "tool-output-error", toolCallId: event.id, errorText: event.output || "Failed.", dynamic: true } : { type: "tool-output-available", toolCallId: event.id, output: event.output, dynamic: true });
      case "compaction":
        return compacted(event.state, event.summary);
    }
  };
  const served = await serve(await mcpTools(tools, { write, closeText, steer }), turn.signal);
  write({ type: "start-step" });
  try {
    await agent.run(found, { ...turn, mcp: served.mcp, emit, steerable: (given) => void (take = given) });
  } finally {
    closeText();
    compacted("dropped");
    for (const id of own) write({ type: "tool-output-error", toolCallId: id, errorText: turn.signal.aborted ? "Stopped." : "It didn't finish.", dynamic: true });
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
  let said = "";
  const emit = (event: AgentEvent) => {
    if (event.type === "text") said += event.delta;
  };
  await agent.run(found, { cwd: noFolder(), model, effort: null, fast: null, session: null, ...ask, mcp: null, ephemeral: true, env: await shellEnv(), approve: async () => false, emit });
  return said;
}

/**
 * A chat's reply from a coding agent: one of its turns, with the chat's system prompt and tools (its subagents, turns of their
 * own); its conversation's kept with the chat (`keep`), and the next goes on with it.
 */
export async function agentChunks(turn: { thread: Thread; ctx: ToolContext; store: Store; via: AgentModelOf & Pick<AgentTurn, "effort" | "fast">; steers: Steered; learned: (levels: Levels) => void; keep: (session: string) => Promise<unknown> }): Promise<Produced> {
  const { thread, ctx, store, via, steers, learned, keep } = turn;
  const chat: ChatAgent = { ...via, learned, env: await shellEnv() };
  const tools = { ...createTools(ctx, store), ...subagentTools(ctx, (ask, running) => subagent(chat, { ctx, store, ask, running })) };
  const session = thread.agentSession?.agent === via.agent.id ? thread.agentSession.id : null;
  const chunks = new ReadableStream<UIMessageChunk>({
    start: async (controller) => {
      const write = (chunk: UIMessageChunk) => controller.enqueue(chunk);
      write({ type: "start", messageId: randomUUID(), messageMetadata: { from: thread.messages.length } });
      try {
        const done = await agentReply({
          ...chat,
          session,
          prompt: thread.messages.at(-1)?.role === "assistant" ? "Go on from where you stopped." : agentPrompt(thread, session !== null),
          system: systemPrompt(ctx),
          cwd: ctx.cwd ?? noFolder(),
          tools,
          steers,
          ephemeral: false,
          signal: ctx.signal,
          approve: ({ id, tool, summary }) => ctx.approve(id ?? randomUUID(), tool, summary),
          write: (chunk) => {
            if (chunk.type === "tool-output-available" && ctx.cwd) worktreeChanged(ctx.cwd);
            write(chunk);
          },
        });
        if (done.session) await keep(done.session);
        write({ type: "finish", finishReason: ctx.signal.aborted ? "other" : "stop" });
      } catch (error) {
        write({ type: "error", errorText: messageOf(error) });
      }
      controller.close();
    },
  });
  return { chunks };
}

/** How much of a background agent's conversation, as text, it keeps for a follow-up. */
const MEMORY_CHARS = 60_000;

/**
 * A subagent: another turn of the same agent and model, in a conversation of its own that isn't kept, with the app's tools
 * (but starting subagents and asking the user). Its report is all the chat's agent gets; its reply as it goes (`said`: its
 * words and tool calls) is its tab's (docs/design.md, A run). What it was asked, did and said is kept as text (`keep`), and a
 * follow-up (`before`) is told it first, as the agent's own conversation isn't kept. Its model and effort, if it's given its
 * own (the same agent's), where it works, and whether it only reads, as its ask says.
 */
async function subagent(chat: ChatAgent, o: { ctx: ToolContext; store: Store; ask: SubagentAsk; running: SubagentRunning }): Promise<string> {
  const { ctx, ask } = o;
  const { signal, said, keep } = o.running;
  const own = subagentContext(ctx, ask, signal);
  const picked = ask.model !== null || ask.effort !== null ? await ctx.modelOf(ask.model, ask.effort) : null;
  const { readUIMessageStream } = await import("ai");
  const { readable, writable } = new TransformStream<UIMessageChunk, UIMessageChunk>();
  const feed = writable.getWriter();
  const put = (chunk: UIMessageChunk) => void feed.write(chunk).catch(() => {});
  // Its reply as last heard (in an object: it's set as the stream's read).
  const heard: { log: UIMessage | null } = { log: null };
  const reading = (async () => {
    for await (const log of readUIMessageStream({ stream: readable })) {
      heard.log = log;
      said(log);
    }
  })().catch(() => {});
  put({ type: "start", messageId: randomUUID() });
  let text = "";
  const earlier = ask.before ? memoryText(ask.before) : null;
  let ended = signal.aborted ? "[It was stopped here.]" : "[It failed here.]";
  try {
    await agentReply({
      ...chat,
      ...(picked?.kind === "agent" && { model: picked.model, effort: picked.effort }),
      session: null,
      prompt: earlier ? followUp(earlier, ask.prompt) : ask.prompt,
      system: subagentSystem(own, ask),
      cwd: own.cwd ?? o.store.dir,
      tools: createTools(own, o.store, { subagent: true, readOnly: ask.readOnly }),
      ephemeral: true,
      signal,
      approve: ({ id, tool, summary }) => ctx.approve(id ?? `subagent-${Date.now()}`, tool, summary),
      write: (chunk) => {
        put(chunk);
        if (chunk.type === "text-delta") text += chunk.delta;
        if (chunk.type === "tool-output-available" && own.cwd) worktreeChanged(own.cwd);
      },
    });
    ended = "";
  } finally {
    await feed.close().catch(() => {});
    await reading;
    if (ended && signal.aborted) ended = "[It was stopped here.]";
    const did = heard.log ? linesOf({ id: heard.log.id, role: "assistant", text: "", parts: heard.log.parts, createdAt: Date.now() }) : [];
    keep({ transcript: clip([...(earlier ? [earlier] : []), `Asked: ${ask.prompt}`, ...did, ...(ended ? [ended] : [])].join("\n\n"), MEMORY_CHARS) });
  }
  return text.trim() || "The background agent finished without a report.";
}

/** What a part tells an agent of the chat: its words; a file (all but text, an image) as a line saying it wasn't sent. */
function partWords(part: UIMessage["parts"][number]): string[] {
  if (part.type === "file") return [NO_IMAGE];
  return part.type === "text" ? [part.text] : [];
}

/** A part of a reply, as its agent's told of it: its words, or its tool call's name. */
function replyWords(part: UIMessage["parts"][number]): string[] {
  if (part.type === "text") return [part.text];
  return "toolCallId" in part ? [`[${part.type.replace(/^tool-/, "")}]`] : [];
}

const wordsOf = (message: Message) =>
  (message.parts ?? [{ type: "text" as const, text: message.text }])
    .map(fileAsText)
    .flatMap(partWords)
    .filter(Boolean)
    .join("\n\n");

/** An agent's turn's prompt: the user's messages since its last reply; with a new conversation, the chat so far quoted before them. */
function agentPrompt(thread: Thread, goingOn: boolean): string {
  const lastReply = thread.messages.map((m) => m.role).lastIndexOf("assistant");
  const now = thread.messages.slice(lastReply + 1).flatMap((m) => (m.role === "user" ? [wordsOf(m)] : [])).join("\n\n");
  const before = thread.messages.slice(0, lastReply + 1);
  if (goingOn || before.length === 0) return now;
  const said = before.map((m) => (m.role === "user" ? `User: ${wordsOf(m)}` : `You: ${(m.parts ?? []).flatMap(replyWords).join("\n") || m.text}`));
  return `<conversation-so-far>\n${said.join("\n\n")}\n</conversation-so-far>\n\n${now}`;
}
