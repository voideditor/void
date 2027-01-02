// A Codex turn as the app has it (cli-agents/codex.ts, from the build), against a stand-in app-server: what it's run with
// (its code mode's host on, which its web search runs in; in its thread's settings its own tools off but that, the user's own MCP
// servers off, the app's server's tools offered directly, and its model told to ask with them); a web search, with what it found, and a page it
// opened from it; its words, two messages one after the other a paragraph
// apart, never run together (a question and "Sent the question through the tool." came as "…BothSent …"), and a message
// after a call; its own questions (none's offered), answered, and when said as its words followed, by telling it to
// ask with ask_user_options. A turn with no tools (a quick answer) has nothing said of them. New chats and their
// follow-ups run in Void's own Codex home using the original home's login. Older chats resume in their original
// home and are marked read there, preserving earlier unread turns. A live turn accepts follow-ups and agent reports
// in order and tells the app when a message needs another turn. A conversation OpenAI refuses since its web search was offered
// directly in it (0.2.76 to 0.2.78) goes on in a new one, told what's been said; one that fails otherwise isn't started again.
// Usage: node e2e/codex-turn.js   (after a build)
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { TMP } = require("./lib/scratch");
// codex.ts asks Electron whether the app's packaged, and a reply tells its windows of changes. Out of Electron its module is only
// its program's path (codex-pick.js).
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false }, BrowserWindow: { getAllWindows: () => [] } } };
const MAIN = path.join(__dirname, "..", "dist", "main");
const { codex } = require(path.join(MAIN, "cli-agents", "codex.js"));
/** The chat's own prompt and tools, and the user's shell, which a reply is made with (reply): none of them checked here. */
const fake = (file, exports) => (require.cache[file] = { id: file, filename: file, loaded: true, exports });
fake(path.join(MAIN, "agent", "index.js"), { createTools: () => ({}), systemPrompt: () => "You're in Void." });
fake(path.join(MAIN, "shellEnv.js"), { shellEnv: async () => ({ PATH: process.env.PATH, HOME: WORK, CODEX_HOME: HOME, TEST_LOGIN: "chatgpt" }) });
const { agentChunks } = require(path.join(MAIN, "cli-agents", "reply.js"));

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

const WORK = path.join(TMP, "codex-turn");
const HOME = path.join(WORK, "codex-home");
const PRIVATE = path.join(HOME, "void");
const LOG = path.join(WORK, "said.jsonl");
const STAND_IN = path.join(WORK, "codex");
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
// The user's own MCP server, in their Codex config.
fs.writeFileSync(path.join(HOME, "config.toml"), '[mcp_servers.theirs]\ncommand = "their-server"\n');

const QUESTION = { title: "What are you testing in Void?", options: ["The question UI", "The PR workflow", "Both"] };
const ASKED = `${QUESTION.title}\n${QUESTION.options.map((o) => `- ${o}`).join("\n")}`;
// Conversations a turn fails in: one OpenAI refuses for the web search offered directly in it, and one it's too busy for.
const REFUSED = {
  stuck: JSON.stringify({ type: "error", error: { message: "Invalid Value: 'tools'. Function 'web.run' is reserved for use by this model and must match the configured schema.", type: "invalid_request_error", param: "tools", code: null }, status: 400 }),
  busy: "We're currently experiencing high demand.",
};
// The stand-in app-server: what it's run with and told, a line each (LOG). Its turn, with the app's tools: its own question
// asked (item/tool/requestUserInput), then said as its words (request_user_input_async's), then a message streamed, a call
// of the app's, and a message not streamed; it ends once it's told (turn/steer), or soon. With none, one message.
fs.writeFileSync(
  STAND_IN,
  `#!${process.execPath}
const fs = require("node:fs");
const home = process.env.CODEX_HOME;
const login = process.env.TEST_LOGIN;
const log = (entry) => fs.appendFileSync(${JSON.stringify(LOG)}, JSON.stringify({ home, ...entry }) + "\\n");
log({ argv: process.argv.slice(2), sqlite: process.env.CODEX_SQLITE_HOME, hasToolToken: !!process.env.VOID_MCP_TOKEN });
const said = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
let threadId = "t1";
const note = (method, params) => said({ method, params: { threadId, turnId: "u1", ...params } });
const item = (item) => (note("item/started", { item }), note("item/completed", { item }));
const answers = new Map();
const asked = (method, params) => new Promise((resolve) => { const id = 900 + answers.size; answers.set(id, resolve); said({ id, method, params }); });
let tools = false;
let active = "fake-org";
let told = () => {};
function end() {
  const firstUnread = { type: "turn", turnId: threadId === "earlier" ? "u0" : "u1" };
  note("thread/readState/changed", { readState: { firstUnread, revision: "r1" } });
  note("thread/readState/changed", { threadId: "other", readState: { firstUnread, revision: "other" } });
  note("turn/completed", { turn: { id: "u1", status: "completed", error: null } });
}
const REFUSED = ${JSON.stringify(REFUSED)};
async function play() {
  if (REFUSED[threadId]) return note("turn/completed", { turn: { id: "u1", status: "failed", error: { message: REFUSED[threadId] } } });
  // Keep this turn open until the last steer, even without a tool call. Time out if steering never registers.
  if (threadId === "live") return setTimeout(end, 5000);
  if (home === ${JSON.stringify(PRIVATE)} && ["refresh", "switch", "rotated"].includes(login)) {
    if (login === "rotated") fs.writeFileSync(${JSON.stringify(path.join(WORK, "rotated"))}, "ready");
    const refresh = (previousAccountId) => asked("account/chatgptAuthTokens/refresh", { reason: "unauthorized", previousAccountId });
    log({ refreshed: await refresh("fake-org") });
    if (login === "refresh") log({ wrongWorkspace: await refresh("another-org") });
  }
  if (!tools) return item({ type: "agentMessage", id: "m0", text: "Short answer." }), end();
  log({ answered: await asked("item/tool/requestUserInput", { threadId: "t1", turnId: "u1", itemId: "c1", isBlocking: true, questions: [{ id: "q1", header: "Testing", question: ${JSON.stringify(QUESTION.title)}, isOther: true, isSecret: false, options: ${JSON.stringify(QUESTION.options.map((label) => ({ label, description: "" })))} }] }) });
  const steered = new Promise((resolve) => { told = resolve; setTimeout(resolve, 5000); });
  item({ type: "agentMessage", id: "c2", text: ${JSON.stringify(ASKED)}, phase: "final_answer", delivery: "async", questions: [${JSON.stringify(QUESTION)}] });
  note("item/started", { item: { type: "agentMessage", id: "m1", text: "" } });
  for (const delta of ["Sent the question ", "through the tool."]) note("item/agentMessage/delta", { itemId: "m1", delta });
  note("item/completed", { item: { type: "agentMessage", id: "m1", text: "Sent the question through the tool." } });
  item({ type: "mcpToolCall", id: "c3", server: "void", tool: "list_agents", status: "completed", arguments: {}, result: { content: [{ type: "text", text: "[]" }] } });
  note("item/completed", { item: { type: "agentMessage", id: "m2", text: "Done." } });
  // As Codex says them: which it is, and what it found, only as it ends; a page opened from the search's results by no address.
  const web = (id, ended) => (note("item/started", { item: { type: "webSearch", id, query: "", action: null, results: null } }), note("item/completed", { item: { type: "webSearch", id, ...ended } }));
  const found = (title, url) => ({ type: "text_result", title, url, snippet: "…" });
  web("w1", { query: "newest electron", action: { type: "search", query: "newest electron", queries: null }, results: [found("Electron Releases", "https://releases.electronjs.org/"), found("Electron", "https://www.electronjs.org/")] });
  web("w2", { query: "", action: { type: "other" }, results: [found("Electron Releases", "https://releases.electronjs.org/")] });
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
    if (m.method === "account/read") said({ id: m.id, result: { account: login === "out" ? null : { type: "chatgpt" }, requiresOpenaiAuth: true } });
    else if (m.method === "config/read") said({ id: m.id, result: { config: {
      cli_auth_credentials_store: login === "persist" ? "file" : "ephemeral",
      sqlite_home: login === "shared" ? ${JSON.stringify(HOME)} : null,
    } } });
    else if (m.method === "getAuthStatus") {
      let status = { authMethod: "chatgpt", authToken: m.params.refreshToken ? "new-access" : "fake-access" };
      if (login === "rotated" && fs.existsSync(${JSON.stringify(path.join(WORK, "rotated"))})) status.authToken = "already-replaced";
      if (login === "switch" && m.params.refreshToken) active = "switched-org";
      if (login === "out") status = { authMethod: null, authToken: null };
      if (login === "key") status = { authMethod: "apikey", authToken: "fake-key" };
      said({ id: m.id, result: { ...status, requiresOpenaiAuth: true } });
    }
    else if (m.method === "accountSession/list") said({ id: m.id, result: { sessions: [
      { isActive: false, selectedWorkspaceAccountId: "another-org" },
      { isActive: true, selectedWorkspaceAccountId: active },
    ] } });
    else if (m.method === "account/login/start" && login === "error") said({ id: m.id, error: { code: -32000, message: "Rejected " + m.params.accessToken } });
    else if (m.method === "account/login/start") said({ id: m.id, result: { type: m.params.type } });
    else if (m.method === "thread/resume" && m.params.threadId === "gone") said({ id: m.id, error: { code: -32600, message: "no rollout found for thread id gone" } });
    else if (m.method === "thread/start" || m.method === "thread/resume") {
      threadId = m.params.threadId ?? "t1";
      tools = Object.hasOwn(m.params.config, "mcp_servers.void");
      said({ id: m.id, result: { thread: { id: threadId } } });
    }
    else if (m.method === "thread/readState/update" && threadId === "conflict") said({ id: m.id, error: { code: -32000, message: "Read state changed" } });
    else if (m.method === "turn/start") { said({ id: m.id, result: { turn: { id: "u1" } } }); void play(); }
    else if (m.method === "turn/steer" && threadId === "live" && m.params.input[0]?.text === "Next turn") {
      said({ id: m.id, error: { code: -32000, message: "No active turn" } });
      end();
    }
    else if (m.method === "turn/steer") { said({ id: m.id, result: { turnId: "u1" } }); told(); }
    else said({ id: m.id, result: {} });
  }
});
`,
  { mode: 0o755 },
);

/** One turn on the stand-in: what it was run with and told (LOG), and its words, a part each, as the reply writes them (a call ends one). */
async function turn(mcp, { session = null, ephemeral = false, steerable, login = "chatgpt" } = {}) {
  fs.rmSync(LOG, { force: true });
  const parts = [""];
  const calls = [];
  let saved;
  const emit = (event) => {
    if (event.type.startsWith("tool") && event.id.startsWith("w")) return void calls.push(event);
    if (event.type === "session") saved = event.id;
    else if (event.type === "text") parts[parts.length - 1] += event.delta;
    else if (parts.at(-1) !== "") parts.push("");
  };
  const env = { PATH: process.env.PATH, HOME: WORK, CODEX_HOME: HOME, TEST_LOGIN: login };
  await codex.run({ path: STAND_IN, how: "ChatGPT plan" }, { cwd: WORK, model: "", effort: null, fast: null, session, prompt: "call a tool to ask me the q", system: "You're in Void.", mcp, ephemeral, approve: async () => false, emit, steerable, signal: new AbortController().signal, env });
  const said = messages();
  return { said, saved, calls, parts: parts.filter(Boolean), of: (method) => said.find((entry) => entry.method === method)?.params };
}

/** A chat's reply, as the app asks for it (reply.ts), going on in `session`: what the stand-in was told, its chunks, and the session it's kept with. */
async function reply(session) {
  fs.rmSync(LOG, { force: true });
  const chat = [["user", "The code word is heron."], ["assistant", "Noted."], ["user", "What was the code word?"]].map(([role, text], i) => ({ id: `m${i}`, role, text, finished: true, createdAt: i }));
  let kept = null;
  const { chunks } = await agentChunks({
    thread: { id: "chat", messages: chat, agentSession: { agent: "codex", id: session } }, ctx: { cwd: WORK, signal: new AbortController().signal, approve: async () => false }, store: {},
    via: { provider: "codex", agent: codex, found: { path: STAND_IN, how: "ChatGPT plan" }, model: "", effort: null, fast: null }, learned() {}, failed() {}, keep: async (id) => void (kept = id),
  });
  const seen = [];
  for await (const chunk of chunks) seen.push(chunk);
  return { said: messages(), kept, seen, error: seen.find((c) => c.type === "error")?.errorText };
}

const messages = () => fs.readFileSync(LOG, "utf8").trim().split("\n").map((line) => JSON.parse(line));

(async () => {
  const appServer = { name: "void", url: "http://127.0.0.1:9/mcp", token: "t0ken" };
  const { said, saved, calls, parts, of } = await turn(appServer);
  const { clientInfo } = of("initialize");
  check(clientInfo.name === "void" && clientInfo.title === "Void" && clientInfo.version === require("../package.json").version, "Codex receives Void's name and the desktop app's version", clientInfo);
  const helper = said.find((m) => m.home === HOME && m.argv);
  const chat = said.find((m) => m.home === PRIVATE && m.argv);
  check(chat?.sqlite === PRIVATE && isDeepStrictEqual(chat.argv, ["app-server", "--enable", "code_mode_host", "-c", 'cli_auth_credentials_store="ephemeral"']), "the chat server uses Void's Codex home and database with the code mode host on (its web search runs in it) and credentials in memory", chat);
  check(isDeepStrictEqual(helper?.argv, ["app-server", "--disable", "code_mode_host"]), "the one asked for the login has its code mode host off", helper);
  check(helper && !helper.hasToolToken && chat?.hasToolToken, "only the chat server receives the app's MCP token", helper);
  const got = said.find((m) => m.method === "getAuthStatus");
  const signedIn = said.find((m) => m.method === "account/login/start");
  check(got?.home === HOME && got.params.includeToken && !got.params.refreshToken, "read the existing login from the user's Codex home", got);
  check(signedIn?.home === PRIVATE && signedIn.params.type === "chatgptAuthTokens" && signedIn.params.accessToken === "fake-access" && signedIn.params.chatgptAccountId === "fake-org", "use the active workspace's login without another browser sign-in", signedIn);
  check(saved === "void:t1" && said.find((m) => m.method === "thread/start")?.home === PRIVATE && !of("thread/start").ephemeral, "a new persistent chat saves a private session ID", saved);
  const { config, developerInstructions } = of("thread/start");
  const off = ["shell_tool", "unified_exec", "view_image", "image_generation", "computer_use", "browser_use", "in_app_browser", "apps", "plugins", "goals", "sleep_tool", "tool_suggest", "hooks"].filter((f) => config[`features.${f}`] !== false);
  check(off.length === 0, "its shell, images, browsers, apps, plugins, goals, sleep, tool suggestions and hooks off", off);
  check(config.web_search === "live" && !Object.hasOwn(config["features.code_mode"], "direct_only_tool_namespaces"), "its web search on, where Codex has it, inside exec: offered directly, OpenAI refuses it for some models, and every chat on them failed", config);
  check(config["tools.experimental_request_user_input"]?.enabled === false, "its own questions off (request_user_input and its async twin)", config["tools.experimental_request_user_input"]);
  check(config["agents.enabled"] === false, "its subagents off (spawn_agent and the rest)", config["agents.enabled"]);
  check(JSON.stringify(config["features.code_mode"]?.excluded_tool_namespaces) === JSON.stringify(["functions", "clock"]), "its own tools inside exec (apply_patch, its MCP resources', its clock's) off", config["features.code_mode"]);
  check(!Object.hasOwn(config, "mcp_servers.theirs.enabled"), "no override for a server missing from Void's home (Codex would reject its missing transport)");
  const app = config["mcp_servers.void"];
  check(app?.url === "http://127.0.0.1:9/mcp" && app.default_tools_approval_mode === "approve" && app.bearer_token_env_var === "VOID_MCP_TOKEN", "the app's MCP server, its token by its variable, its tools allowed without asking", app);
  check(JSON.stringify(app?.omit_tools_from) === JSON.stringify(["deferred", "code_mode"]), "its tools offered directly: not deferred to a tool search, nor only inside exec", app?.omit_tools_from);
  check(/ask_user_options/.test(developerInstructions) && /never send_message_to_user_async/.test(developerInstructions) && /never through exec/.test(developerInstructions), "its model told to call the app's tools directly, and ask with them, not with send_message_to_user_async", developerInstructions);
  check(/ask_user_text/.test(developerInstructions) && /Void asks for permission/.test(developerInstructions) && !/\bgit\b|proposal tools/i.test(developerInstructions), "Codex gets the normal question and approval instructions without a Git workflow", developerInstructions);

  const answered = said.find((entry) => entry.answered)?.answered;
  check(/ask_user_options/.test(answered?.answers?.q1?.answers?.[0] ?? ""), "its own question (item/tool/requestUserInput) answered by telling it to ask with ask_user_options, not with nothing", answered);
  const steered = of("turn/steer");
  check(steered?.threadId === "t1" && steered.expectedTurnId === "u1" && /ask_user_options/.test(steered.input?.[0]?.text ?? ""), "its own question said as its words: it's told, as its turn goes on, to ask with ask_user_options", steered);

  const call = (id, name, input) => ({ type: "tool-start", id, name, server: null, input });
  const ended = (id, output) => ({ type: "tool-end", id, output, error: false });
  check(isDeepStrictEqual(calls, [
    call("w1", "web_search", {}), call("w1", "web_search", { query: "newest electron" }), ended("w1", [{ title: "Electron Releases", url: "https://releases.electronjs.org/" }, { title: "Electron", url: "https://www.electronjs.org/" }]),
    call("w2", "web_search", {}), call("w2", "web_fetch", { url: "https://releases.electronjs.org/" }), ended("w2", "Done."),
  ]), "a web search says what it looked for, with links to what it found, and a page opened from it is a page read", calls);

  const words = [ASKED, "Sent the question through the tool.", "Done."];
  check(isDeepStrictEqual(parts, words), "consecutive completed messages and the message after a call each get their own text part", parts);

  const update = "thread/readState/update";
  check(!of(update), "private chats need no read receipt in the user's Codex app", of(update));
  fs.writeFileSync(path.join(PRIVATE, "config.toml"), '[mcp_servers.extra]\ncommand = "extra-server"\n');
  const again = await turn(null, { session: saved, login: "refresh" });
  const resumedIn = again.said.find((m) => m.method === "thread/resume");
  check(resumedIn?.home === PRIVATE && resumedIn.params.threadId === "t1" && !again.of("thread/start") && again.saved === saved, "resume the same thread in Void's home across server restarts", resumedIn?.home);
  check(resumedIn?.params.config["mcp_servers.extra.enabled"] === false, "MCP servers in the private Codex config are also disabled");
  const refreshed = again.said.find((m) => m.refreshed)?.refreshed;
  check(again.said.some((m) => m.home === HOME && m.method === "getAuthStatus" && m.params.refreshToken) && refreshed?.accessToken === "new-access" && refreshed.chatgptAccountId === "fake-org", "request fresh access from the original login on a refresh", refreshed);
  const wrong = again.said.find((m) => m.wrongWorkspace)?.wrongWorkspace;
  check(wrong?.code < 0 && !wrong.accessToken, "never return tokens for a different workspace", wrong);
  const rotated = await turn(null, { session: saved, login: "rotated" });
  check(rotated.said.some((m) => m.refreshed?.accessToken === "already-replaced") && !rotated.said.some((m) => m.params?.refreshToken), "use a login already refreshed by Codex without forcing another refresh");
  const switched = await turn(null, { session: saved, login: "switch" });
  const denied = switched.said.find((m) => m.refreshed)?.refreshed;
  check(denied?.code < 0 && !denied.accessToken, "a workspace switch in Codex cannot change the login during a turn", denied);
  const key = await turn(null, { login: "key" });
  check(isDeepStrictEqual(key.of("account/login/start"), { type: "apiKey", apiKey: "fake-key" }) && key.saved === "void:t1", "an existing API key login also works in memory");
  for (const [login, reason] of [["out", "sign-out"], ["persist", "forced file storage"], ["shared", "a forced shared database"]]) {
    const refused = await turn(null, { session: saved, login }).then(() => false, () => true);
    check(refused && !messages().some((m) => ["account/login/start", "thread/start", "thread/resume", "turn/start"].includes(m.method)), `no login or shared chat fallback after ${reason}`);
  }
  const failure = await turn(null, { login: "error" }).then(() => null, (error) => error.message);
  check(failure && !failure.includes("fake-access") && !messages().some((m) => m.method === "thread/start"), "a rejected login cannot expose the access token in the error");

  const old = await turn(null, { session: "legacy" });
  check(old.of("thread/resume")?.config["mcp_servers.theirs.enabled"] === false, "legacy turns still disable the original profile's MCP servers");
  check(old.saved === "legacy" && old.of("thread/resume")?.threadId === "legacy" && old.said.every((m) => m.home === HOME), "an older chat resumes with its original ID and Codex home", old.saved);
  const mark = old.of(update);
  check(mark?.threadId === "legacy" && mark.operation?.type === "read" && mark.expectedRevision === "r1", "mark this reply read in Codex using its own thread's revision", mark);
  const resumed = await turn(null, { session: "conflict" });
  check(resumed.of(update)?.threadId === "conflict" && resumed.said.filter((m) => m.method === update).length === 1 && resumed.parts[0] === "Short answer.", "a resumed chat keeps the reply and never retries over a newer read state", resumed.of(update));
  const earlier = await turn(null, { session: "earlier" });
  check(!earlier.of(update), "leave earlier unread turns alone", earlier.of(update));

  const ready = Promise.withResolvers();
  const running = turn(appServer, { session: "live", steerable: ready.resolve });
  const take = await Promise.race([ready.promise, running.then(() => null)]);
  const report = "[agent report] Background agent says hello";
  const image = [{ type: "image", mimeType: "image/png", data: "AQID" }, { type: "text", text: "See this" }];
  const outcomes = [];
  if (take) for (const prompt of ["Check totals", image, report, "Next turn"]) {
    outcomes.push(await take(prompt, { id: "input-" + outcomes.length, place() { throw new Error("No echoes on this server"); } }));
  }
  const received = (await running).said.filter((m) => m.method === "turn/steer").map((m) => m.params);
  const text = (value) => ({ type: "text", text: value, text_elements: [] });
  const inputs = [[text("Check totals")], [{ type: "image", url: "data:image/png;base64,AQID" }, text("See this")], [text(report)], [text("Next turn")]];
  check(isDeepStrictEqual(received.map((m) => m.input), inputs) && received.every((m) => m.threadId === "live" && m.expectedTurnId === "u1"), "text, images and agent reports reach the active turn once each, in order", received);
  check(received.every((m, i) => m.clientUserMessageId === "input-" + i), "each steer carries its own message ID", received);
  check(isDeepStrictEqual(outcomes, [true, true, true, false]), "without userMessage echoes, place at acknowledgement and follow up only for the rejected message", outcomes);

  const freed = await reply("stuck");
  const asks = freed.said.filter((m) => ["thread/resume", "thread/start", "turn/start"].includes(m.method));
  check(isDeepStrictEqual(asks.map((m) => m.method), ["thread/resume", "turn/start", "thread/start", "turn/start"]) && !freed.error, "a conversation OpenAI refuses for the web search it was offered directly goes on in a new one, in the same reply", { asks: asks.map((m) => m.method), error: freed.error });
  const [first, second] = asks.filter((m) => m.method === "turn/start").map((m) => m.params.input.map((part) => part.text).join("\n"));
  check(!/heron/.test(first) && /<conversation-so-far>[\s\S]*User: The code word is heron\.[\s\S]*You: Noted\.[\s\S]*<\/conversation-so-far>[\s\S]*What was the code word\?/.test(second), "told what's been said, which the old one knew", { first, second });
  check(freed.kept === "void:t1" && freed.seen.some((c) => c.type === "text-delta" && c.delta === "Done."), "and the chat's kept with the new one", freed.kept);
  const gone = await reply("gone");
  const restarted = gone.said.filter((m) => m.method === "turn/start").map((m) => m.params.input.map((part) => part.text).join("\n"));
  check(!gone.error && restarted.length === 1 && /<conversation-so-far>[\s\S]*heron[\s\S]*What was the code word\?/.test(restarted[0]) && gone.kept === "void:t1", "one Codex no longer has starts anew too, told what's been said", { restarted, error: gone.error, kept: gone.kept });
  const busy = await reply("busy");
  check(busy.error === `Codex: ${REFUSED.busy}` && busy.said.filter((m) => m.method === "turn/start").length === 1 && busy.kept === null, "one that fails otherwise says why, and isn't started again", { error: busy.error, kept: busy.kept });

  const quick = await turn(null, { ephemeral: true });
  check(quick.said.every((m) => m.home === HOME) && !quick.of(update), "an ephemeral answer uses the original home without read receipts", quick.of(update));
  const bare = quick.of("thread/start");
  check(bare.developerInstructions === null && !Object.keys(bare.config).some((key) => key.startsWith("mcp_servers.void")) && bare.config.web_search === "disabled", "a turn with no tools (a quick answer): no app's server, nothing said of its tools, no web search", bare);
  const ran = quick.said.filter((m) => m.argv).map((m) => m.argv);
  check(ran.length > 0 && ran.every((argv) => isDeepStrictEqual(argv, ["app-server", "--disable", "code_mode_host"])), "and its code mode host off", ran);
  check(JSON.stringify(quick.parts) === JSON.stringify(["Short answer."]), "its one message said as it is", quick.parts);

  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
