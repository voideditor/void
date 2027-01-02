import { randomUUID } from "node:crypto";
import { NAMING } from "../../shared/internalPrompts";
import { signInAgain } from "../../shared/settingsWords";
import type { ModelOption } from "../../shared/types";
import { BOT_NAMING } from "../agent";
import { isImage, NO_IMAGE, type ToolResult } from "../agent/stream";
import type { Prompt } from "../compaction";
import type { ProviderModel } from "./connections";

/**
 * The model for checks (`--mock-ai`): it streams Markdown quoting the message, word by word. "/tool <name> <json>" calls that
 * tool, then reports its result (several "/tool" lines call each in turn; "/tool@<ms>", that long after the step begins, as a
 * model writing a while first does; a report's too, those its command printed, and another chat's message's); "fail", "fail
 * long", "/fail once" (last) and "/overflow" fail as a provider can, "fail signed out" as a coding agent signed out does; its
 * commands answer in words. A PR review gives its verdict (toolAnswer). A chat that says "(slow compaction)" takes 2 s to
 * summarize, long enough to see it written (Compacting). A message that says "(quiet)" is answered "Noted.", not quoted (a
 * long one would take minutes, word by word); "(table)", with one, a few letters at a time.
 */

/** What it was sent. */
type MockCall = { prompt: Prompt; tools?: { name: string; description?: string | undefined }[] | undefined; providerOptions?: unknown; reasoning?: unknown; maxOutputTokens?: number | undefined };
/** Its answer: words, `delay` ms before they start and `gap` ms between them (`letters` at a time, where it's said); or a tool's call (`delay` ms before it, 100 if none). */
type Answer = { say: string; delay: number; gap: number; letters?: number } | { tool: string; input: string; delay?: number };

const failedOnce = new Set<string>();
const promptText = (m: Prompt[number]) => (typeof m.content === "string" ? m.content : m.content.map((part) => (part.type === "text" ? part.text : "")).join(""));
const PROVIDER_NAMES: Partial<Record<string, string>> = { anthropic: "Anthropic", openai: "OpenAI" };
const words = (say: string, delay = 50, gap = 1): Answer => ({ say, delay, gap });

/** How long a cache mark's kept (" 1h"), if it says so. */
const kept = (mark: unknown) => (typeof mark === "object" && mark !== null && "ttl" in mark && typeof mark.ttl === "string" ? ` ${mark.ttl}` : "");

/** Its commands answered in words (a check's view of what the model's sent), and how many ms before they start. */
const COMMANDS = new Map<string, [number, (call: MockCall) => string]>([
  ["/messages", [50, ({ prompt }) => prompt.flatMap((m) => {
    if (m.role === "system") return [];
    const text = promptText(m).replace(/\s+/g, " ");
    return [`${m.role}: ${text.slice(0, text.startsWith("[Agent message from ") ? 160 : 60)}`];
  }).join("\n\n")]],
  ["/bash-description", [50, ({ tools }) => tools?.find((t) => t.name === "bash")?.description ?? "none"]],
  ["/system", [100, ({ prompt }) => prompt.flatMap((m) => (m.role === "system" ? [m.content] : [])).join("\n")]],
  ["/no images", [50, ({ prompt }) => mockNoImages(prompt)]],
  ["/options", [100, ({ providerOptions }) => JSON.stringify(providerOptions ?? {})]],
  // The messages it was sent marked to be cached (caching.ts), each its role, place and how long it's kept, if not 5 minutes: "system 0 1h · user 3 1h".
  ["/cache", [50, ({ prompt }) => prompt.flatMap((m, i) => { const mark = m.providerOptions?.anthropic?.cacheControl; return mark ? [`${m.role} ${i}${kept(mark)}`] : []; }).join(" · ") || "none"]],
  ["/reasoning", [100, ({ reasoning }) => JSON.stringify(reasoning ?? null)]],
  // The tools it was given, by name.
  ["/tools", [50, ({ tools }) => (tools ?? []).map((t) => t.name).join(" ") || "none"]],
]);

export async function mockModel(option: ModelOption): Promise<ProviderModel> {
  const [{ simulateReadableStream }, { MockLanguageModelV4 }] = await Promise.all([import("ai"), import("ai/test")]);
  return new MockLanguageModelV4({
    provider: option.provider,
    modelId: option.id,
    doStream: async (call) => {
      // Its tokens, as a model would count them: a token about four characters, the cache marks it's sent with (caching.ts) none.
      const input = Math.ceil(JSON.stringify(call.prompt, (key, value: unknown) => (key === "cacheControl" || key === "cachePoint" ? undefined : value)).replaceAll(',"providerOptions":{"anthropic":{}}', "").length / 4);
      const finish = (reason: "stop" | "tool-calls", output: number) => ({
        type: "finish" as const,
        finishReason: { unified: reason, raw: undefined },
        usage: { inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: output, text: output, reasoning: undefined } },
      });
      const answer = answerTo(option, call);
      if ("tool" in answer) {
        const chunks = [{ type: "tool-call" as const, toolCallId: `call-${randomUUID().slice(0, 8)}`, toolName: answer.tool, input: answer.input }, finish("tool-calls", 0)];
        return { stream: simulateReadableStream({ initialDelayInMs: answer.delay ?? 100, chunkDelayInMs: 10, chunks }) };
      }
      // Its words one by one; a summary's (no gap between them) at once.
      const pieces = answer.gap === 0 ? [answer.say] : answer.say.split(answer.letters ? new RegExp(`(?<=^(?:[^]{${answer.letters}})+)`) : /(?<= )/);
      const deltas = pieces.map((delta) => ({ type: "text-delta" as const, id: "text", delta }));
      const chunks = [{ type: "text-start" as const, id: "text" }, ...deltas, { type: "text-end" as const, id: "text" }, finish("stop", Math.ceil(answer.say.length / 4))];
      return { stream: simulateReadableStream({ initialDelayInMs: answer.delay, chunkDelayInMs: answer.gap, chunks }) };
    },
  });
}

/**
 * Test commands belong to the payload, not the app's sender and assignment line; a report's, its "/tool" lines (a command's
 * output), and another chat's message's, those after its attribution (agent/loop.ts).
 */
function payloadOf(said: string): string {
  if (said.startsWith("[Agent message from ")) return said.slice(said.indexOf("\n") + 1);
  const scripted = said.startsWith("[agent report] ") || said.startsWith("From another chat’s agent");
  const calls = scripted ? said.split("\n").filter((line) => line.startsWith("/tool")) : [];
  return calls.length ? calls.join("\n") : said;
}

/** What it answers: a command's words, a tool's call, the last call's result, or the message quoted. Throws as a provider fails. */
function answerTo(option: ModelOption, call: MockCall): Answer {
  const { prompt } = call;
  const compacted = prompt.some((m) => m.role === "user" && promptText(m).startsWith("<conversation-checkpoint>"));
  // This turn: the user's message, then each tool call so far and its result.
  const turn = prompt.slice(prompt.map((m) => m.role).lastIndexOf("user"));
  const first = turn.at(0);
  const said = first?.role === "user" ? promptText(first) : "";
  const spoken = payloadOf(said);
  if (spoken.trim() === "fail") throw new Error("The mock request failed.");
  if (spoken.trim() === "fail long") throw new Error(`Failed after 3 attempts. Last error: Cannot connect to API: getaddrinfo ENOTFOUND ${"bedrock-runtime.us-east-1.amazonaws.com/".repeat(6)}`);
  if (spoken.trim() === "fail signed out") throw new Error(`${signInAgain("Claude Code")} (Not logged in · Please run /login)`);
  const asked = spoken.replace(/(?:^|\n)\/fail once\s*$/, "");
  const answer = commandAnswer(option, { call, said, asked, compacted }) ?? toolAnswer(asked, turn, (call.tools ?? []).map((tool) => tool.name));
  if (answer) return answer;
  // As a dropped connection would, after its tool calls; the first time only, so a retry goes on.
  if (asked !== spoken && !failedOnce.has(said)) {
    failedOnce.add(said);
    throw new Error("Cannot connect to API: the mock's connection dropped.");
  }
  const last = turn.at(-1);
  if (last?.role === "tool") {
    const result = last.content.find((part) => part.type === "tool-result");
    return words(`Tool result: ${JSON.stringify(result && "output" in result ? result.output : null).slice(0, 4000)}`, 100, 10);
  }
  return mockReply(option, asked, call.maxOutputTokens);
}

/** Its answers to compaction's requests, to a request too long ("/overflow"), to naming a task, and to its commands. */
function commandAnswer(option: ModelOption, { call, said, asked, compacted }: { call: MockCall; said: string; asked: string; compacted: boolean }): Answer | null {
  if (/You MUST summarize the conversation above|Update the existing checkpoint in the conversation above/.test(said)) {
    const slow = call.prompt.some((m) => m.role === "user" && promptText(m).includes("(slow compaction)"));
    return words(mockSummary(call.prompt, said, compacted), slow ? 2000 : 10, 0);
  }
  if (asked.trim().startsWith("/overflow") && !compacted) throw new Error("prompt is too long: 213000 tokens > 200000 maximum");
  if (asked.startsWith("<conversation-checkpoint>")) return words(`**${option.label}** (mock) went on from the summary.`);
  // Naming a task (or a PR bot): what its line "AI title: …" says, a second on (as a model takes a moment: its first line
  // shows a while, its page drawn, before the name's swapped in), else its first line.
  if (call.prompt.some((m) => m.role === "system" && (m.content === NAMING || m.content === BOT_NAMING))) {
    const titled = /^AI title: (.+)$/m.exec(said)?.[1];
    return titled ? words(titled, 1000) : words(said.replace(/\n[\s\S]*/, ""));
  }
  const command = COMMANDS.get(asked.trim());
  return command ? words(command[1](call), command[0]) : null;
}

/** A PR bot's verdict on what it read: it fails work that says "do not ship", and warns of work that says "worth a look". */
function verdictOn(read: string) {
  if (read.includes("do not ship")) return { verdict: "fail", summary: "It says do not ship", comment: "Take out what says do not ship." };
  if (read.includes("worth a look")) return { verdict: "warn", summary: "It works, but no test covers it", comment: "Add a test before it's merged." };
  return { verdict: "pass", summary: "It does what the instructions ask" };
}

/** The turn's next "/tool" call; or, a PR review's (prReviewAnswer). */
function toolAnswer(asked: string, turn: Prompt, tools: string[]): Answer | null {
  const results = turn.filter((m) => m.role === "tool");
  if (asked.includes("End with finish_review.")) return prReviewAnswer(results, tools);
  const calls = asked.trim().split(/\n(?=\/tool[@\s])/).map((line) => /^\/tool(?:@(\d+))?\s+([\w-]+)\s*([\s\S]*)$/.exec(line));
  const call = calls[0] ? calls[results.length] : null;
  if (!call) return null;
  const [, delay, tool = "", input = ""] = call;
  return { tool, input: input.trim() || "{}", ...(delay ? { delay: Number(delay) } : {}) };
}

/**
 * A PR bot's next call: the pull request's changes (pr_diff); then, where a line they add says "Learn: …", that kept (save_learning); then
 * its verdict on them, a minute later if a line they add says "review slowly" (a review to stop meanwhile); once it's given, none.
 * "/tools", a line they add, says which tools it has, in its summary; "break the review" fails its reply there, with no verdict.
 */
function prReviewAnswer(results: Prompt, tools: string[]): Answer | null {
  const [changes, ...after] = results;
  if (!changes) return { tool: "pr_diff", input: "{}" };
  const read = changes.role === "tool" ? changes.content.map((part) => (part.type === "tool-result" && part.output.type === "text" ? part.output.value : "")).join("\n") : "";
  const learning = /^\+Learn: (.+)$/m.exec(read)?.[1];
  if (learning && after.length === 0) return { tool: "save_learning", input: JSON.stringify({ learning }) };
  if (after.length > (learning ? 1 : 0)) return null;
  if (/^\+.*break the review/m.test(read)) throw new Error("The mock request failed.");
  const verdict = /^\+\/tools$/m.test(read) ? { verdict: "pass", summary: tools.join(" ") } : verdictOn(read);
  return { tool: "finish_review", input: JSON.stringify(verdict), ...(/^\+.*review slowly/m.test(read) && { delay: 60_000 }) };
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
  return ["## Objective", `- ${asks[0]?.slice(0, 60) ?? "(none)"}`, "", "## Important Context", `- Asked: ${asks.map((a) => a.slice(0, 40)).join(" | ")}`, ...notes].join("\n");
}

/** Refuses a request with images in it, as Bedrock does for a model that takes none; else says how many were left out. */
function mockNoImages(prompt: Prompt): string {
  type Part = Exclude<Prompt[number], { role: "system" }>["content"][number] | Extract<ToolResult["output"], { type: "content" }>["value"][number];
  const parts = prompt.flatMap((m): Part[] => (m.role === "system" ? [] : m.content)).flatMap((p): Part[] => (p.type === "tool-result" && p.output.type === "content" ? p.output.value : [p]));
  if (parts.some(isImage)) throw new Error("This model doesn't support the image field for user messages. Remove image and try again.");
  return `No images here: ${parts.filter((p) => p.type === "text" && p.text === NO_IMAGE).length} left out.`;
}

/**
 * A table with what moved one as it was written, and what its columns go by: links, a path, bold; a line break, prices, dates; and
 * a cell that's nearly a number, with more slashes than any pattern should try twice.
 */
const TABLE = `| Change | What it does | Price | Date |
| --- | --- | --- | --- |
| [#1163](https://github.com/acme/shop/pull/1163) | Tables fill the reply,<br>whatever is in them | $20/mo | 1/2/2027 |
| [#1164](https://github.com/acme/shop/pull/1164) | Right-click works everywhere | $125/mo | 1/3/2027 |
| \`src/cart.ts\` | Adds up **every** item | [$5/mo](https://acme.test/price) | 1/4/2027 |
| Odd | 1${" /".repeat(60)} ! | $1/mo | 1/5/2027 |
| **Last** | The end of it | **$150/mo** | 1/6/2027 |
`;

function mockReply(option: ModelOption, asked: string, maxOutputTokens: number | undefined): Answer {
  if (asked.includes("(quiet)")) return words("Noted.", 300, 40);
  if (asked.includes("(table)")) return { ...words(TABLE, 300, 25), letters: 4 };
  const table = ["| Provider | Model |", "| --- | --- |", `| ${PROVIDER_NAMES[option.provider] ?? option.provider} | \`${option.id}\` |`];
  const code = ["```ts", 'const reply = "done";', "```", "", "```bash", "echo mock-run-button", "```"];
  const most = maxOutputTokens ? ["", `At most ${maxOutputTokens} tokens.`] : [];
  const quoted = [`**${option.label}** (mock) got:`, "", asked.replace(/^/gm, "> "), "", "- Streamed over IPC", "- Rendered as *Markdown*", "", ...code, "", ...table, ...most].join("\n");
  return words(quoted, 300, 40);
}
