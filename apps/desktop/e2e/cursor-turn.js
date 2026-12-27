// Cursor sometimes ends an ACP turn successfully but sends a stream failure as its last words. Exercise both
// automatic retries and Resume in the built app, with a stand-in agent only. Usage: node e2e/cursor-turn.js
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { TMP } = require("./lib/scratch");
const { savedChats } = require("./lib/saved");
const { interruptedLine, resumeButton, whyFailed } = require("./lib/replyFailures");

const work = fs.mkdtempSync(path.join(TMP, "cursor-turn-"));
const data = path.join(work, "data");
const home = path.join(work, "home");
const bin = path.join(work, "bin");
const plan = path.join(work, "turn.json");
const catalog = path.join(work, "models.json");
for (const dir of [path.join(data, "threads"), home, bin]) fs.mkdirSync(dir, { recursive: true });
for (const name of ["gh", "git"]) fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
fs.writeFileSync(catalog, "{}");
fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify([{ id: "demo", name: "Demo" }, { id: "no-project", name: "No project" }]));
const id = randomUUID();
const now = Date.now();
const thread = { id, projectId: "demo", worktreePath: null, worktreeLabel: "", title: "Images", createdAt: now, updatedAt: now, messages: [] };
fs.writeFileSync(path.join(data, "threads", `${id}.json`), JSON.stringify(thread));

// A fresh ID for each new session. Record prompts across processes, not just within one, to catch unwanted replays.
fs.writeFileSync(path.join(bin, "cursor-agent"), `#!${process.execPath}
const fs = require("node:fs");
const file = ${JSON.stringify(plan)};
const send = (m) => console.log(JSON.stringify({ jsonrpc: "2.0", ...m }));
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  if (method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true }, sessionCapabilities: { resume: {} } } });
  if (method === "session/new") return reply({ sessionId: require("node:crypto").randomUUID() });
  if (method === "session/resume") return reply({});
  if (method !== "session/prompt") throw new Error(method);
  const { attempts, prompts } = JSON.parse(fs.readFileSync(file, "utf8"));
  const chunks = attempts[prompts.length] ?? ["Unexpected replay"];
  prompts.push(params);
  fs.writeFileSync(file, JSON.stringify({ attempts, prompts }));
  for (const part of chunks) {
    const update = typeof part === "string" ? { sessionUpdate: "agent_message_chunk", content: { type: "text", text: part } } : part;
    send({ method: "session/update", params: { sessionId: params.sessionId, update } });
  }
  reply({ stopReason: "end_turn" });
});
`, { mode: 0o755 });

async function check(page) {
  page.setDefaultTimeout(15000);
  await page.locator('.kanban .task-row[data-title="Images"]').click();
  const box = page.locator(".thread-composer [role=textbox]");
  const resume = page.locator(resumeButton);
  await page.evaluate(() => {
    window.chunks = [];
    window.bridge.on("ai:chunk", (_, chunk) => window.chunks.push(chunk));
  });

  // One Send (null: a click on Resume). Check both the live stream and the entire saved answer so a diagnostic
  // can't flash and disappear, or a later failure discard an earlier partial answer.
  let session;
  let transcript = "";
  async function turn(typed, attempts, { text = "", failed = false }) {
    fs.writeFileSync(plan, JSON.stringify({ attempts, prompts: [] }));
    if (typed === null) await resume.click();
    else {
      await box.fill(typed);
      await box.press("Enter");
    }
    await page.waitForFunction(() => window.chunks.at(-1) === null);
    await (failed ? resume : page.locator('.thread-composer .send[aria-label="Send"]')).waitFor();
    const chunks = await page.evaluate(() => window.chunks.splice(0));
    const { prompts } = JSON.parse(fs.readFileSync(plan, "utf8"));
    assert.equal(prompts.length, attempts.length, `prompt count for ${typed ?? "Resume"}`);
    if (attempts.length === 2) assert.deepEqual(prompts[1], prompts[0]);
    session ??= prompts[0].sessionId;
    assert.equal(prompts[0].sessionId, session);
    assert.equal(chunks.filter((c) => c?.type === "text-delta").map((c) => c.delta).join(""), text);
    // Its chat says so, never the page's own error.
    assert.deepEqual(chunks.filter((c) => c?.type === "error"), []);
    assert.equal(await page.locator(".error-popup").count(), 0);
    if (failed) assert.equal(await whyFailed(page), "Cursor’s connection was interrupted. Please try again.");
    else assert.equal(await interruptedLine(page).count(), 0);
    const saved = savedChats(data)[0];
    assert.equal(saved.agentSession.id, session);
    transcript += text;
    const parts = saved.messages.filter((m) => m.role === "assistant").flatMap((m) => m.parts);
    assert.equal(parts.filter((p) => p.type === "text").map((p) => p.text).join(""), transcript);
    return prompts[0].prompt;
  }

  const closed = "\n\nError: v: WritableIterable is closed";
  const split = ["\n", "\nErr", "or: RetriableError: Writable", "Iterable is closed"];

  // Fail on the first turn, before any successful answer could have saved Cursor's session ID.
  await turn("Start work", [["Halfway." + closed]], { text: "Halfway.", failed: true });
  const continuation = await turn(null, [[closed], split], { failed: true });
  // Told what the user saw of the reply cut off, as every agent going on after one is, and what it was answering, as an ACP agent
  // is (cli-agents/prompts.ts cutOff): its own record can lose them.
  const told = "<your-reply-cut-off>\nYour last reply was cut off partway. You'd been asked:\nStart work\n\nWhat the user saw of it:\nHalfway.\n</your-reply-cut-off>\n\n";
  assert.deepEqual(continuation, [{ type: "text", text: `${told}Go on from where you stopped.` }]);
  assert.deepEqual(await turn(null, [["Finished."]], { text: "Finished." }), continuation);
  console.log("ok  Partial work is not replayed and survives another failed Resume; a second click still works");

  await box.focus();
  const png = await box.evaluate((el) => {
    const canvas = document.createElement("canvas");
    canvas.getContext("2d").fillRect(0, 0, 1, 1);
    const data = canvas.toDataURL().split(",")[1];
    const clipboardData = new DataTransfer();
    clipboardData.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], "dot.png", { type: "image/png" }));
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    return data;
  });
  await page.locator(".thread-composer .file-card img").waitFor();
  const image = await turn("Describe this", [[closed], ["One dot."]], { text: "One dot." });
  assert.deepEqual(image.slice(-2), [{ type: "image", mimeType: "image/png", data: png }, { type: "text", text: "Describe this" }]);
  console.log("ok  Cursor retries once with the same session, text and pasted PNG; only the answer is streamed and saved");

  const prompt = await turn("Try again", [split, [closed]], { failed: true });
  assert.equal(savedChats(data)[0].messages.at(-1).role, "user");
  assert.deepEqual(await turn(null, [["Recovered."]], { text: "Recovered." }), prompt);
  console.log("ok  A split failure and a second failure stop at Resume, which recovers the unanswered message");

  const tool = { sessionUpdate: "tool_call", toolCallId: "read1", name: "read_file", status: "completed", rawOutput: "File contents" };
  await turn("Inspect file", [[tool, closed]], { failed: true });
  const quote = ["The log said:", closed, "\n\nThis was a connection issue."];
  await turn(null, [quote], { text: quote.join("") });
  const calls = savedChats(data)[0].messages.flatMap((m) => m.parts ?? []).filter((p) => p.toolCallId === tool.toolCallId);
  assert.deepEqual(calls.map((p) => p.output), [tool.rawOutput]);
  console.log("ok  A tool alone prevents automatic replay; a quoted diagnostic followed by more text stays intact");
}

(async () => {
  const env = { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}`, VOID_DATA_DIR: data, VOID_MODELS_PATH: catalog, VOID_PROVIDER_ENV: "{}", VOID_AGENT_BIN: bin };
  for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME", "VOID_SUPABASE_URL", "VOID_REAL_AGENTS"]) delete env[key];
  const app = await electron.launch({ executablePath: require("electron"), args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"], env });
  try {
    await check(await app.firstWindow());
  } finally {
    await app.close();
  }
})();
