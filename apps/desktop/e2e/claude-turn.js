// A Claude Code turn's words, as the app hears them (cli-agents/claude-code.ts's ClaudeTurn, from the build): streamed as
// they're written, then sent again whole, a block to a message (its text block 0 there, though it streamed as block 1
// after its thinking). Said once, not twice (a task's name came out "Fix totalsFix totals"); said whole when nothing came
// streamed; and a message with two text blocks says both. A web search of its own gives links to what it found.
// Usage: node e2e/claude-turn.js   (after a build)
const path = require("node:path");
const { ClaudeTurn } = require(path.join(__dirname, "..", "dist", "main", "cli-agents", "claude-code.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

/** What a turn says, fed `messages` as the Agent SDK gives them. */
function said(messages) {
  let text = "";
  const turn = new ClaudeTurn({ emit: (event) => event.type === "text" && (text += event.delta) });
  for (const message of messages) turn.handle(message);
  return text;
}
const stream = (event) => ({ type: "stream_event", parent_tool_use_id: null, event });
const whole = (id, block) => ({ type: "assistant", parent_tool_use_id: null, message: { id, content: [block] } });

// Thinking first (block 0), then its words (block 1), streamed; then each sent again whole, one to a message.
const thought = [
  stream({ type: "message_start", message: { id: "m1" } }),
  stream({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "A short name." } }),
  stream({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Fix " } }),
  stream({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "totals" } }),
  whole("m1", { type: "thinking", thinking: "A short name." }),
  whole("m1", { type: "text", text: "Fix totals" }),
];
check(said(thought) === "Fix totals", "streamed after its thinking, then sent whole as its own message: said once", said(thought));

const unstreamed = [whole("m2", { type: "text", text: "Round to cents" })];
check(said(unstreamed) === "Round to cents", "nothing streamed: said whole, once", said(unstreamed));

// Words, a tool call, more words: each streamed, then sent whole.
const two = [
  stream({ type: "message_start", message: { id: "m3" } }),
  stream({ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "Reading it. " } }),
  stream({ type: "content_block_delta", index: 2, delta: { type: "text_delta", text: "Done." } }),
  whole("m3", { type: "text", text: "Reading it. " }),
  whole("m3", { type: "text", text: "Done." }),
];
check(said(two) === "Reading it. Done.", "two blocks of words in a message, both streamed: each said once", said(two));

// Its web search: its result to the model is words; what it found, each once, comes beside it.
const calls = [];
const search = new ClaudeTurn({ emit: (event) => event.type.startsWith("tool") && calls.push(event) });
const releases = { title: "Electron Releases", url: "https://releases.electronjs.org/" };
const site = { title: "Electron", url: "https://www.electronjs.org/" };
search.handle(whole("m4", { type: "tool_use", id: "s1", name: "WebSearch", input: { query: "newest electron" } }));
search.handle({ type: "user", parent_tool_use_id: null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "s1", content: "Web search results for query: …" }] }, tool_use_result: { query: "newest electron", results: ["Looking.", { tool_use_id: "srv1", content: [releases, site] }, { tool_use_id: "srv2", content: [releases] }, "45 is the newest."], durationSeconds: 1 } });
const shown = [{ type: "tool-start", id: "s1", name: "WebSearch", server: null, input: { query: "newest electron" } }, { type: "tool-end", id: "s1", output: [releases, site], error: false }];
check(JSON.stringify(calls) === JSON.stringify(shown), "a web search: what it looked for, then links to what it found, each once", calls);

console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
