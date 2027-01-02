// The Codex the app comes with, and the program beside it that its web search runs in (scripts/codex.mjs), as real as they ship: a
// chat's turn run by the app's own modules (cli-agents/codex.ts, from the build), its model a stand-in for OpenAI's API on this
// computer. codex-turn.js checks the app's side against a stand-in Codex; this, that the real one still takes what it's told, so an
// update of it (Dependabot's, .github/dependabot.yml) that offers its model a tool of its own, no longer searches, or changes its
// protocol fails here, on the Mac and Windows. e2e/send-now.js has the messages sent as it works. And that its license and notice,
// copied by hand, are still those of the version the app has. No account, no credits.
// Usage: node e2e/codex-real.js   (after a build); CODEX=<another's program> tries that one.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
delete process.env.VOID_AGENT_BIN;
// codex.ts asks Electron whether the app's packaged. Out of Electron its module is only its program's path.
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false } } };
const MAIN = path.join(__dirname, "..", "dist", "main", "cli-agents");
const { bundledCodex, codex } = require(path.join(MAIN, "codex.js"));
const { codexEnv } = require(path.join(MAIN, "codex-home.js"));
const { serve } = require(path.join(MAIN, "bridge.js"));
/** The Codex the app comes with. */
const PINNED = require("../package.json").dependencies["@openai/codex"];
/** One whose own catalog of models, which it falls back on here, has it in code mode, as OpenAI has every one now. */
const MODEL = "gpt-6.2-sol";
const FOUND = [{ title: "Electron Releases", url: "https://releases.electronjs.org/" }, { title: "Electron", url: "https://www.electronjs.org/" }];

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 2000)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- the stand-in API: the turn's first request is answered with a script that searches the web, the next with "Done.". A search is
// answered with two results, as OpenAI's is.
const asked = [];
const searches = [];
const other = new Set();
const server = http.createServer((req, res) => {
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const { pathname } = new URL(req.url, "http://stand-in");
    const json = (value, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    if (pathname === "/v1/alpha/search") {
      searches.push(JSON.parse(raw));
      return json({ output: "Electron 45 is out.", results: FOUND.map((found) => ({ type: "text_result", ...found, snippet: "…" })) });
    }
    if (req.method !== "POST" || pathname !== "/v1/responses") {
      other.add(`${req.method} ${pathname}`);
      return json({ error: { message: "Not here." } }, 404);
    }
    const body = JSON.parse(raw);
    asked.push(body);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const id = `r${asked.length}`;
    const item = asked.length === 1
      ? { type: "custom_tool_call", id: "ct1", call_id: "call_1", name: "exec", namespace: "functions", input: 'text(await tools.web__run({ search_query: [{ q: "newest electron" }] }));' }
      : { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: "Done." }], phase: "final_answer" };
    send("response.created", { response: { id } });
    send("response.output_item.done", { output_index: 0, item });
    send("response.completed", { response: { id, output: [item], usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
    res.end();
  });
});

/** Its own license or notice, as its repository has it at the version the app has; null, it can't be asked now. */
const upstream = (file) => fetch(`https://raw.githubusercontent.com/openai/codex/rust-v${PINNED}/${file}`, { signal: AbortSignal.timeout(15_000) }).then((res) => (res.ok ? res.text() : null), () => null);

(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const work = path.join(TMP, "codex-real");
  fs.rmSync(work, { recursive: true, force: true });
  const home = path.join(work, "codex");
  fs.mkdirSync(path.join(home, "void"), { recursive: true });
  const provider = { name: "OpenAI", base_url: `http://127.0.0.1:${server.address().port}/v1`, wire_api: "responses", requires_openai_auth: true, request_max_retries: 0, stream_max_retries: 0, supports_websockets: false };
  const config = `model_provider = "standin"\n[model_providers.standin]\n${Object.entries(provider).map(([k, v]) => `${k} = ${JSON.stringify(v)}\n`).join("")}`;
  for (const dir of [home, path.join(home, "void")]) fs.writeFileSync(path.join(dir, "config.toml"), config);
  fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "sk-void-e2e-not-a-real-key" }), { mode: 0o600 });
  const env = { ...process.env, CODEX_HOME: home };
  // Never the user's own Codex: its chats and its login are in its home.
  if (codexEnv(env).CODEX_HOME !== home) throw new Error("Codex would use a home that isn't the check's.");

  const file = process.env.CODEX || bundledCodex();
  console.log(`     (${execFileSync(file, ["--version"], { encoding: "utf8" }).trim()})`);
  const served = await serve(new Map([["bash", { description: "Run a command.", inputSchema: { type: "object", properties: {} }, call: async () => [{ type: "text", text: "" }] }]]), new AbortController().signal);
  const events = [];
  const error = await codex
    .run({ path: file, how: "Test" }, { cwd: work, model: MODEL, effort: null, fast: null, session: null, prompt: "Find the newest Electron.", system: "You're in Void.", mcp: served.mcp, ephemeral: false, approve: async () => false, emit: (event) => events.push(event), signal: new AbortController().signal, env })
    .then(() => null, (err) => err.message);
  served.stop();

  check(!error && events.some((e) => e.type === "text" && e.delta === "Done."), "the real Codex takes the turn it's given, with the app's settings, and answers", { error, events });
  const [first, second] = asked;
  const tools = [...(first?.tools ?? []), ...(first?.input ?? []).filter((item) => item.type === "additional_tools").flatMap((item) => item.tools)];
  const offered = tools.flatMap((t) => (t.tools ? t.tools.map((own) => `${t.name}.${own.name}`) : [t.name ?? t.type])).sort();
  // Its shell, its edits, its images, its browsers, its subagents and its questions are off (codex-tools.ts): one a newer Codex has
  // that isn't here is to be turned off there, or let.
  check(same(offered, ["functions.exec", "functions.send_message_to_user_async", "functions.wait", "mcp__void.bash"]), "its model is offered the app's tools directly, and of its own only its scripts, which search the web", offered);
  const inside = JSON.stringify(tools).match(/### `([^`]+)`/g)?.map((name) => name.slice(5, -1)) ?? [];
  check(same(inside, ["web__run"]), "and its scripts have its web search alone in them", inside);

  check(searches.length === 1 && searches[0].commands?.search_query?.[0]?.q === "newest electron", "a script run in the program beside it searches the web", { searches, next: second?.input?.slice(-1) });
  check(searches[0]?.settings?.external_web_access === true, "the web as it is, not a copy of it", searches[0]?.settings);
  const result = JSON.stringify(second?.input?.findLast((item) => item.type === "custom_tool_call_output") ?? null);
  check(result.includes("Electron 45 is out."), "and what it found goes back to its model", result);
  const calls = events.filter((e) => e.type.startsWith("tool")).map(({ type, name, input, output, error: failed }) => (type === "tool-end" ? { output, failed } : { name, input }));
  check(same(calls.at(-1), { output: FOUND, failed: false }) && calls.some((c) => c.name === "web_search" && c.input?.query === "newest electron"), "its chat shows the search, with links to what it found", calls);

  if (!process.env.CODEX) for (const notice of ["LICENSE", "NOTICE"]) {
    const theirs = await upstream(notice);
    if (theirs === null) console.log(`     (couldn't ask GitHub for Codex's ${notice}: not checked)`);
    else check(fs.readFileSync(path.join(__dirname, "..", "build", "codex", notice), "utf8").replaceAll("\r\n", "\n") === theirs, `the ${notice} that ships with it is Codex ${PINNED}'s (build/codex/${notice}: copy https://github.com/openai/codex/blob/rust-v${PINNED}/${notice} there)`);
  }
  if (other.size) console.log(`     (the stand-in also answered 404 to: ${[...other].join(", ")})`);
  server.closeAllConnections();
  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
