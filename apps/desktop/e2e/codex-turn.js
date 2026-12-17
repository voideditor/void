// A Codex turn as the app has it (cli-agents/codex.ts, from the build), against a stand-in app-server: what it's run with
// (its code mode's host off; in its thread's settings its own tools off, the user's own MCP servers off, the app's server's
// tools offered directly, and its model told to ask with them); its words, two messages one after the other a paragraph
// apart, never run together (a question and "Sent the question through the tool." came as "…BothSent …"), and a message
// after a call not; its own questions (none's offered), answered, and when said as its words followed, by telling it to
// ask with ask_user_options. A turn with no tools (a quick answer) has nothing said of them.
// Usage: node e2e/codex-turn.js   (after a build)
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
// codex.ts asks Electron whether the app's packaged. Out of Electron its module is only its program's path (codex-pick.js).
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false } } };
const { codex } = require(path.join(__dirname, "..", "dist", "main", "cli-agents", "codex.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

const WORK = path.join(TMP, "codex-turn");
const HOME = path.join(WORK, "codex-home");
const LOG = path.join(WORK, "said.jsonl");
const STAND_IN = path.join(WORK, "codex");
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
// The user's own MCP server, in their Codex config.
fs.writeFileSync(path.join(HOME, "config.toml"), '[mcp_servers.theirs]\ncommand = "their-server"\n');

const QUESTION = { title: "What are you testing in Void?", options: ["The question UI", "The PR workflow", "Both"] };
const ASKED = `${QUESTION.title}\n${QUESTION.options.map((o) => `- ${o}`).join("\n")}`;
// The stand-in app-server: what it's run with and told, a line each (LOG). Its turn, with the app's tools: its own question
// asked (item/tool/requestUserInput), then said as its words (request_user_input_async's), then a message streamed, a call
// of the app's, and a message not streamed; it ends once it's told (turn/steer), or soon. With none, one message.
fs.writeFileSync(
  STAND_IN,
  `#!${process.execPath}
const fs = require("node:fs");
const log = (entry) => fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify(entry) + "\\n");
log({ argv: process.argv.slice(2) });
const said = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
const note = (method, params) => said({ method, params: { threadId: "t1", turnId: "u1", ...params } });
const item = (item) => (note("item/started", { item }), note("item/completed", { item }));
const answers = new Map();
const asked = (method, params) => new Promise((resolve) => { const id = 900 + answers.size; answers.set(id, resolve); said({ id, method, params }); });
let tools = false;
let told = () => {};
const end = () => note("turn/completed", { turn: { id: "u1", status: "completed", error: null } });
async function play() {
  if (!tools) return item({ type: "agentMessage", id: "m0", text: "Short answer." }), end();
  log({ answered: await asked("item/tool/requestUserInput", { threadId: "t1", turnId: "u1", itemId: "c1", isBlocking: true, questions: [{ id: "q1", header: "Testing", question: ${JSON.stringify(QUESTION.title)}, isOther: true, isSecret: false, options: ${JSON.stringify(QUESTION.options.map((label) => ({ label, description: "" })))} }] }) });
  const steered = new Promise((resolve) => { told = resolve; setTimeout(resolve, 5000); });
  item({ type: "agentMessage", id: "c2", text: ${JSON.stringify(ASKED)}, phase: "final_answer", delivery: "async", questions: [${JSON.stringify(QUESTION)}] });
  note("item/started", { item: { type: "agentMessage", id: "m1", text: "" } });
  for (const delta of ["Sent the question ", "through the tool."]) note("item/agentMessage/delta", { itemId: "m1", delta });
  note("item/completed", { item: { type: "agentMessage", id: "m1", text: "Sent the question through the tool." } });
  item({ type: "mcpToolCall", id: "c3", server: "void", tool: "tell_user", status: "completed", arguments: {}, result: { content: [{ type: "text", text: "Told." }] } });
  note("item/completed", { item: { type: "agentMessage", id: "m2", text: "Done." } });
  await steered;
  end();
}
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let at = buffer.indexOf("\\n"); at >= 0; at = buffer.indexOf("\\n")) {
    const m = JSON.parse(buffer.slice(0, at));
    buffer = buffer.slice(at + 1);
    if (m.method === undefined) { answers.get(m.id)?.(m.result ?? m.error); continue; }
    log({ method: m.method, params: m.params });
    if (m.id === undefined) continue;
    if (m.method === "account/read") said({ id: m.id, result: { account: { type: "chatgpt" }, requiresOpenaiAuth: true } });
    else if (m.method === "thread/start") { tools = Object.hasOwn(m.params.config, "mcp_servers.void"); said({ id: m.id, result: { thread: { id: "t1" } } }); }
    else if (m.method === "turn/start") { said({ id: m.id, result: { turn: { id: "u1" } } }); void play(); }
    else if (m.method === "turn/steer") { said({ id: m.id, result: { turnId: "u1" } }); told(); }
    else said({ id: m.id, result: {} });
  }
});
`,
  { mode: 0o755 },
);

/** One turn on the stand-in: what it was run with and told (LOG), and its words, a part each, as the reply writes them (a call ends one). */
async function turn(mcp) {
  fs.rmSync(LOG, { force: true });
  const parts = [""];
  const emit = (event) => {
    if (event.type === "text") parts[parts.length - 1] += event.delta;
    else if (event.type !== "session" && parts.at(-1) !== "") parts.push("");
  };
  const env = { PATH: process.env.PATH, HOME: WORK, CODEX_HOME: HOME };
  await codex.run({ path: STAND_IN, how: "ChatGPT plan" }, { cwd: WORK, model: "", effort: null, fast: null, session: null, prompt: "call a tool to ask me the q", system: "You're in Void.", mcp, ephemeral: false, approve: async () => false, emit, signal: new AbortController().signal, env });
  const said = fs.readFileSync(LOG, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { said, parts: parts.filter(Boolean), of: (method) => said.find((entry) => entry.method === method)?.params };
}

(async () => {
  const { said, parts, of } = await turn({ name: "void", url: "http://127.0.0.1:9/mcp", token: "t0ken" });
  const { clientInfo } = of("initialize");
  check(clientInfo.name === "void" && clientInfo.title === "Void" && clientInfo.version === require("../package.json").version, "Codex receives Void's name and the desktop app's version", clientInfo);
  check(JSON.stringify(said[0].argv) === JSON.stringify(["app-server", "--disable", "code_mode_host"]), "run as its app-server with its code mode's host off (exec and wait run nothing)", said[0].argv);
  const { config, developerInstructions } = of("thread/start");
  const off = ["shell_tool", "unified_exec", "view_image", "image_generation", "computer_use", "browser_use", "in_app_browser", "apps", "plugins", "goals", "sleep_tool", "tool_suggest", "hooks"].filter((f) => config[`features.${f}`] !== false);
  check(off.length === 0 && config.web_search === "disabled", "its shell, images, browsers, apps, plugins, goals, sleep, tool suggestions, hooks and web search off", off);
  check(config["tools.experimental_request_user_input"]?.enabled === false, "its own questions off (request_user_input and its async twin)", config["tools.experimental_request_user_input"]);
  check(config["agents.enabled"] === false, "its subagents off (spawn_agent and the rest)", config["agents.enabled"]);
  check(JSON.stringify(config["features.code_mode"]?.excluded_tool_namespaces) === JSON.stringify(["functions", "clock"]), "its own tools inside exec (apply_patch, its MCP resources', its clock's) off", config["features.code_mode"]);
  check(config["mcp_servers.theirs.enabled"] === false, "the user's own MCP servers (their Codex config's) off", config["mcp_servers.theirs.enabled"]);
  const app = config["mcp_servers.void"];
  check(app?.url === "http://127.0.0.1:9/mcp" && app.default_tools_approval_mode === "approve" && app.bearer_token_env_var === "VOID_MCP_TOKEN", "the app's MCP server, its token by its variable, its tools allowed without asking", app);
  check(JSON.stringify(app?.omit_tools_from) === JSON.stringify(["deferred", "code_mode"]), "its tools offered directly: not deferred to a tool search, nor only inside exec", app?.omit_tools_from);
  check(/ask_user_options/.test(developerInstructions) && /never send_message_to_user_async/.test(developerInstructions) && /never through exec/.test(developerInstructions), "its model told to call the app's tools directly, and ask with them, not with send_message_to_user_async", developerInstructions);

  const answered = said.find((entry) => entry.answered)?.answered;
  check(/ask_user_options/.test(answered?.answers?.q1?.answers?.[0] ?? ""), "its own question (item/tool/requestUserInput) answered by telling it to ask with ask_user_options, not with nothing", answered);
  const steered = of("turn/steer");
  check(steered?.threadId === "t1" && steered.expectedTurnId === "u1" && /ask_user_options/.test(steered.input?.[0]?.text ?? ""), "its own question said as its words: it's told, as its turn goes on, to ask with ask_user_options", steered);

  const words = [`${ASKED}\n\nSent the question through the tool.`, "Done."];
  check(JSON.stringify(parts) === JSON.stringify(words), "two messages one after the other a paragraph apart (never run together), a message after a call not", parts);

  const quick = await turn(null);
  const bare = quick.of("thread/start");
  check(bare.developerInstructions === null && !Object.keys(bare.config).some((key) => key.startsWith("mcp_servers.void")), "a turn with no tools (a quick answer): no app's server, nothing said of its tools", bare);
  check(JSON.stringify(quick.parts) === JSON.stringify(["Short answer."]), "its one message said as it is", quick.parts);

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
