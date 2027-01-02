// A message sent as the agent works, for every kind of provider (docs/design.md, Sending while a reply goes; the user's ask, Dec 26:
// "can we make sure all the big providers - claude, codex, cursor, and the others - can properly be both steered and 'Send now'ed"),
// on the Mac and Windows (.github/workflows/e2e.yml). In the built app, by its box and its buttons: Enter's goes into the reply as it
// goes, nothing stopped for it, or, where the agent has no way in (Cursor), stays queued for its turn's end; ⌘↩'s waits for that too;
// Send now, and Stop with messages waiting, cut what the agent's doing (a tool's call as it runs, half a sentence), and it answers
// them next, and any it had but hadn't got to.
// Claude Code and Codex are the real ones, those the app comes with, their model a stand-in on this computer (lib/standInModel.js):
// what's checked is what their model was sent (each message once: the user's report, Dec 26, "sometimes messages get double sent";
// sent-once.js has every way a turn can end), so an update of either that changes how they take a message fails here. Cursor,
// OpenCode and Hermes, which can't come with the checks, are stand-ins (lib/standInAcp.js). No account, no credits.
// Usage: node e2e/send-now.js [part ...]   (after a build); --parts lists them.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { savedChats } = require("./lib/saved");
const { TMP } = require("./lib/scratch");
const { launcher } = require("./lib/standInAcp");
const { standInModel, SLOW_PAGE, WRITES_SLOWLY, THINKS, ASKS, HALF } = require("./lib/standInModel");

const APP = path.join(__dirname, "..");
/** Enter's messages wait this long here (10 s in the app). */
const WAIT = 400;
const LATER = process.platform === "darwin" ? "Meta+Enter" : "Control+Enter";
const npm = createRequire(path.join(APP, "package.json"));
const exe = (name) => (process.platform === "win32" ? `${name}.exe` : name);

/** The Claude Code the app comes with, signed in by its settings to the stand-in (cli-agents/claude-settings.ts). */
function claudeCode({ work, model }) {
  const home = path.join(work, "claude");
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, "settings.json"), JSON.stringify({ env: { ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: "sk-ant-api03-void-e2e-not-a-real-key" } }));
  const sdk = createRequire(npm.resolve("@anthropic-ai/claude-agent-sdk"));
  const file = path.join(path.dirname(sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)), exe("claude"));
  return { found: { path: file, how: "Test", home, bySettings: true }, model: "claude-opus-5-5" };
}

/** The Codex the app comes with, signed in by an API key, its model the stand-in: in a home of its own, as is the app's inside it. */
function codex({ work, model }) {
  const home = path.join(work, "codex");
  fs.mkdirSync(path.join(home, "void"), { recursive: true });
  const provider = { name: "Stand-in", base_url: `${model.url}/v1`, wire_api: "responses", requires_openai_auth: true, request_max_retries: 0, stream_max_retries: 0, supports_websockets: false };
  const config = `model_provider = "standin"\n[model_providers.standin]\n${Object.entries(provider).map(([k, v]) => `${k} = ${JSON.stringify(v)}\n`).join("")}`;
  for (const dir of [home, path.join(home, "void")]) fs.writeFileSync(path.join(dir, "config.toml"), config);
  fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ auth_mode: "apikey", OPENAI_API_KEY: "sk-void-e2e-not-a-real-key" }), { mode: 0o600 });
  const vendor = path.join(path.dirname(createRequire(npm.resolve("@openai/codex/package.json")).resolve(`@openai/codex-${process.platform}-${process.arch}/package.json`)), "vendor");
  const file = fs.readdirSync(vendor).map((target) => path.join(vendor, target, "bin", exe("codex"))).find((f) => fs.existsSync(f));
  return { found: { path: file, how: "Test" }, model: "gpt-6.2-sol", env: { CODEX_HOME: home } };
}

const acp = (name, kind) => ({ work, bin, model }) => ({ found: { path: launcher(bin, name, kind, { log: path.join(work, "agent.jsonl"), url: model.url }), how: "Test" }, model: "" });

/** OpenCode itself, its model the stand-in (OPENCODE, its program): its config by a variable, all it keeps in the check's home. */
const openCode = ({ model }) => {
  const options = { baseURL: `${model.url}/v1`, apiKey: "not-a-real-key" };
  const config = { autoupdate: false, share: "disabled", permission: "allow", model: "standin/m", small_model: "standin/m", provider: { standin: { npm: "@ai-sdk/anthropic", name: "Stand-in", options, models: { m: { name: "M", tool_call: true, limit: { context: 100_000, output: 8000 } } } } } };
  return { found: { path: process.env.OPENCODE, how: "Test" }, model: "standin/m", env: { OPENCODE_CONFIG_CONTENT: JSON.stringify(config), OPENCODE_DISABLE_AUTOUPDATE: "1", OPENCODE_DISABLE_MODELS_FETCH: "1" } };
};

/**
 * Hermes itself, the same (HERMES, its program), in a home that's a scratch one (HERMES_HOME): in a new one it makes itself an
 * environment first, for as long as minutes, so it's run there once before (HERMES_HOME=<a new folder> hermes acp).
 */
const hermes = ({ model }) => {
  const { HERMES: file, HERMES_HOME: home } = process.env;
  fs.writeFileSync(path.join(home, "config.yaml"), `model:\n  default: claude-opus-5-5\n  provider: custom\n  base_url: ${model.url}\n  api_key: not-a-real-key\n  api_mode: anthropic_messages\n`);
  return { found: { path: file, how: "Test" }, model: "" };
};

/** The app's own loop, as for an API key: the AI SDK's Anthropic model, its API the stand-in. */
const apiKey = () => ({ found: null, model: "test" });

/**
 * `waits`: a message can't go into its turn as it goes, so it waits for its end. `real`: its model's the stand-in server's, so what
 * it was sent is known. `asks`: the user's asked before its calls, as they are till they say not to: only of its own, never the app's.
 * `named`: only run when it's named, by hand, with a program of this computer's (lib/standInAcp.js has what it does):
 * OPENCODE=<its program> node e2e/send-now.js "OpenCode itself"
 */
const KINDS = {
  "Claude Code": { id: "claude-code", real: true, set: claudeCode },
  Codex: { id: "codex", real: true, set: codex },
  Cursor: { id: "cursor-agent", waits: true, asks: true, set: acp("cursor-agent", "cursor") },
  OpenCode: { id: "opencode-cli", set: acp("opencode", "opencode") },
  "OpenCode 1": { id: "opencode-cli", set: acp("opencode", "opencode1") },
  Hermes: { id: "hermes", set: acp("hermes", "hermes") },
  "API key": { id: "codex", real: true, set: apiKey },
  "OpenCode itself": { id: "opencode-cli", real: true, named: true, set: openCode },
  "Hermes itself": { id: "hermes", real: true, named: true, set: hermes },
};
const ALL = Object.keys(KINDS).filter((name) => !KINDS[name].named);
const only = process.argv.slice(2);
if (only[0] === "--parts") {
  console.log(JSON.stringify(ALL));
  process.exit(0);
}

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 3000)}`}`);
  if (!ok) failures++;
}
async function until(fn, ms = 20_000) {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await fn()) return true;
  return false;
}

async function launch(name, { id, asks = false, set }) {
  const model = await standInModel();
  const work = fs.mkdtempSync(path.join(TMP, `send-now-${name.replace(/\W/g, "")}-`));
  const [home, data, bin] = ["home", "data", "bin"].map((dir) => path.join(work, dir));
  for (const dir of [home, data, bin]) fs.mkdirSync(dir);
  const given = set({ work, bin, model });
  const save = (file, value) => fs.writeFileSync(path.join(data, `${file}.json`), JSON.stringify(value));
  save("setup", { email: "t@example.com", at: Date.now() });
  save("projects", [{ id: "no-project", name: "No project" }]);
  save("api", {});
  save("cli-agents", { [id]: { found: given.found ?? { path: path.join(bin, "none"), how: "Test" }, models: [{ id: given.model, label: "Test" }] } });
  save("chat-settings", { autoApprove: !asks });
  if (process.platform !== "win32") fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  const env = {
    ...process.env, HOME: home, USERPROFILE: home, SHELL: "/bin/sh", ...(process.platform !== "win32" && { PATH: `${bin}:/usr/bin:/bin` }),
    VOID_AGENT_BIN: bin, VOID_DATA_DIR: data, VOID_MODELS_PATH: path.join(data, "api.json"), VOID_PROVIDER_ENV: "{}",
    // Claude Code's: nothing it reports, or looks for.
    DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_AUTOUPDATER: "1", ...given.env,
  };
  for (const key of ["VOID_REAL_AGENTS", "VOID_SUPABASE_URL", "XDG_DATA_HOME", "XDG_CONFIG_HOME"]) delete env[key];
  const app = await electron.launch({ executablePath: require("electron"), args: [APP, "--hidden", "--mock-ai", `--queue-wait=${WAIT}`], env });
  if (!given.found) await app.evaluate(({ app }, url) => {
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const { Providers } = load("./providers");
    Providers.prototype.agentFor = async () => null;
    Providers.prototype.languageModel = async () => load("@ai-sdk/anthropic").createAnthropic({ baseURL: `${url}/v1`, apiKey: "not-a-real-key" })("claude-opus-5-5");
  }, model.url);
  const page = await app.firstWindow();
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator(".new-chat").waitFor();
  return { app, page, model, data, work, errors };
}

/** Stopped before it's said a word, an agent has what it was sent: its model never reads that twice, whatever's sent or pressed next. */
async function once({ at, model, page, log, box, send, says, idle, queued, sendAll }) {
  const [alone, first, second] = ["alone", "first", "second"].map((which) => `${THINKS}, ${which}`);
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const read = () => model.asks.at(-1).map(([, words]) => words).join("\n");
  /** Its model has been asked, with `text` in it. */
  const asked = (text) => until(() => read().includes(text));
  /** As a Stop past the first 5 s is: before, a message alone goes back in the box. */
  const stop = async () => (await page.evaluate((id) => window.api.stopReply(id), id), idle());
  const eachOnce = (what, texts) => {
    const counts = texts.map((text) => [text, read().split(`«${text}»`).length - 1]);
    check(counts.every(([, n]) => n === 1), at(what), { counts, asked: model.asks.at(-1) });
  };

  await send(alone);
  await asked(alone);
  await stop();
  await send("Then the footer");
  check(await says("Answered: Then the footer"), at("stopped as it thought, then sent another: that's answered"), await log.innerText());
  await idle();
  eachOnce("its model has each once", [alone, "Then the footer"]);

  // Sent now as it thinks, then stopped before it's said a word to that.
  await send(first);
  await asked(first);
  await send(second, LATER);
  await until(async () => (await queued()) === 1);
  await sendAll.click();
  await asked(second);
  await stop();
  const asks = model.asks.length;
  await page.locator('.composer button[aria-label="Resume"]').click();
  check(await until(() => model.asks.length > asks), at("Resume, with nothing new, asks it again"));
  eachOnce("with neither message sent again", [first, second]);
  await stop();

  // Enter pressed twice, the second as the first's still being handled.
  await box.fill("«Ship it»");
  await Promise.all([page.keyboard.press("Enter"), page.keyboard.press("Enter")]);
  check(await says("Answered: Ship it"), at("Enter pressed twice: answered once"), await log.innerText());
  await idle();
  const sent = [alone, "Then the footer", first, second, "Ship it"];
  eachOnce("and at the end its model has every message once", sent);
  const bubbles = await log.locator(".user-message .message-text").allTextContents();
  check(bubbles.slice(-sent.length).join() === sent.map((text) => `«${text}»`).join(), at("each once in the chat, in order"), bubbles);
}

async function kind(name) {
  const { waits, real, named } = KINDS[name];
  const { app, page, model, data, work, errors } = await launch(name, KINDS[name]);
  const at = (what) => `${name}: ${what}`;
  const log = page.locator(".messages:not([hidden])");
  const box = page.locator(".composer [role=textbox]:visible");
  const send = async (text, key = "Enter") => {
    await box.fill(`«${text}»`);
    await box.press(key);
  };
  const queued = () => log.locator(".queued").count();
  const sent = () => until(async () => (await queued()) === 0, 5000);
  /** Enter's wait over, for a message just sent: with the agent, or, where it can't be, still queued. */
  const waited = () => (waits ? page.waitForTimeout(WAIT + 300) : sent());
  const says = (text) => log.getByText(text, { exact: true }).waitFor().then(() => true, () => false);
  const idle = () => until(async () => (await page.evaluate(async () => (await window.api.getState()).replying.length)) === 0);
  const chat = () => savedChats(data)[0];
  // All that's queued: the pair under it, Send now or Send all. Of several, one's own is at its left, as it's pointed at.
  const sendAll = log.locator(".steer-queue-actions").last().getByRole("button", { name: /^Send/ });
  /** A reply going, a call that reads a page under way: that page. */
  const slow = async (ms) => {
    const n = model.pages.length;
    await send(SLOW_PAGE);
    await until(() => model.pages.length > n, ms);
    return model.pages[n];
  };
  /** What the stand-in agents were sent, and did (STAND_IN_LOG). */
  const told = () => fs.readFileSync(path.join(work, "agent.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  try {
    // ---- Enter, as a tool's call runs
    // Hermes takes a while to say its first word.
    let slowPage = await slow(named ? 120_000 : 20_000);
    check(!!slowPage, at("a reply going, a call that reads a page under way"), { asks: model.asks, other: [...model.other], chat: chat()?.failed ?? null });
    await send("Also check refunds");
    if (waits) {
      await page.waitForTimeout(WAIT + 700);
      check((await queued()) === 1 && (await sendAll.isVisible()) && slowPage.open, at("Enter's message, which can't go in, stays queued, its Send there, and nothing's stopped for it"));
    } else {
      check(await sent(), at("Enter's message is sent once its wait's over"));
      await page.waitForTimeout(700);
      check(slowPage.open, at("and nothing's stopped for it: the call runs on"));
    }
    slowPage.letGo();
    if (waits) check(await says("Read it."), at("the turn goes on to its end"), await log.innerText());
    check(await says("Answered: Also check refunds"), at(waits ? "and it's answered then" : "it goes in as the call ends, and is answered in the same turn"), await log.innerText());
    await idle();
    if (waits) {
      // Each time it wouldn't (its chat's name is asked of it too, at once), and no other.
      const trust = () => ({ refused: told().filter((m) => m.refused).length, told: told().filter((m) => m.started && m.trust).length });
      check((await until(() => trust().refused > 0 && trust().told === trust().refused, 5000)), at("it won't start in a folder it hasn't been told to trust: told to then, and only then"), trust());
      const own = chat().messages.flatMap((m) => m.parts ?? []).filter((p) => p.toolCallId?.includes("-ls-"));
      check(own.length > 0 && own.every((p) => p.toolName === "`ls`" && p.input.command === "ls" && p.state === "output-available"), at("the calls of its own meanwhile, in the chat with all they were given"), own);
    } else if (real) {
      const asked = model.asks.at(-1).map(([who, words]) => (/refunds/.test(words) ? "refunds" : who));
      check(asked.at(-2) === "result" && asked.at(-1) === "refunds" && model.asks.length === 2, at("its model had it right after the call's result, with nothing asked of it between"), model.asks.at(-1));
    }

    // ---- Send now, as a tool's call runs: two queued with ⌘↩
    slowPage = await slow();
    await send("First thing", LATER);
    await send("Second thing", LATER);
    await until(async () => (await queued()) === 2);
    await page.waitForTimeout(WAIT + 300);
    check((await queued()) === 2 && slowPage.open, at("⌘↩'s messages wait for the turn's end"));
    const pressed = Date.now();
    await sendAll.click();
    check(await until(() => slowPage.gone, 6000), at("sent now, they cut the call that was running"));
    check(await says("Answered: First thing, Second thing"), at("and both are answered at once, together"), await log.innerText());
    const took = Date.now() - pressed;
    check(took < 8000, at(`within seconds (${took} ms), the slow page never read`), took);
    await idle();
    const bubbles = await log.locator(".user-message .message-text").allTextContents();
    check(bubbles.slice(-2).join() === "«First thing»,«Second thing»", at("each a message of its own in the chat"), bubbles);
    const parts = chat().messages.flatMap((m) => m.parts ?? []).filter((p) => /web_?fetch|terminal|MCP/.test(p.type + (p.toolName ?? "")));
    check(parts.length === 2 && parts[0].state === "output-available" && /The user stopped this\./.test(parts[1].errorText ?? ""), at("each call's in the chat once: the one that was cut says it was stopped; the one before it, what it read"), parts.map((p) => [p.type, p.toolName, p.state, p.errorText ?? p.output]));
    check(!chat().stopped && !chat().failed && !chat().steers, at("the chat isn't left stopped, failed, or with anything queued"), { stopped: chat().stopped, failed: chat().failed, steers: chat().steers });

    // ---- one sent with Enter, waiting for the call's end (or the turn's), as another's sent now
    slowPage = await slow();
    await send("Already sent");
    await waited();
    await page.waitForTimeout(500);
    await send("Then this", LATER);
    await until(async () => (await queued()) === (waits ? 2 : 1));
    // Of the two queues, the later one's alone grayed (--dimmed-more; Mathew's call, Dec 31), by it or anything round it in the
    // chat; the send-now queue's, Enter's here where it waits, as a message sent is (Mathew's call, Jan 2: "messages in send now
    // queue shouldn't be grayed out").
    const grays = () =>
      log.evaluate((el) => {
        const probe = el.appendChild(document.createElement("i"));
        probe.style.opacity = "var(--dimmed-more)";
        const dimmed = Number(getComputedStyle(probe).opacity);
        probe.remove();
        const faded = (message) => {
          let opacity = 1;
          for (let at = message; at && at !== el; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity);
          return opacity;
        };
        const of = (queue) => [...el.querySelectorAll(`.steer-queue[data-queue="${queue}"] .queued-row > .message`)].map(faded);
        return { now: of("now"), later: of("later"), dimmed };
      });
    const grayed = (g) => g.now.length === (waits ? 1 : 0) && g.later.length === 1 && g.now.every((o) => o === 1) && g.later.every((o) => o === g.dimmed);
    let looked = await grays();
    await until(async () => grayed((looked = await grays())), 2000);
    check(grayed(looked), at(`the later queue's message grayed (--dimmed-more)${waits ? ", the send-now queue's not" : ""}`), looked);
    await sendAll.click();
    const cut = await until(() => slowPage.gone, 6000);
    // Where the one sent with Enter still waits in its own queue (an agent with no way in as it goes), the later queue's Send sends
    // that queue alone (Mathew's call, Dec 31): the other goes as it would have, at the turn's end, answered all the same, with it
    // or after it.
    const answeredBoth = () => until(async () => {
      const said = (await log.innerText()).split("\n").flatMap((line) => (line.startsWith("Answered: ") ? line.slice("Answered: ".length).split(", ") : []));
      return said.includes("Already sent") && said.includes("Then this");
    }, 20000);
    const answered = waits ? await answeredBoth() : await says("Answered: Already sent, Then this");
    check(cut && answered, at("one sent before, not yet taken in, isn't lost as another's sent now: both are answered"), await log.innerText());
    await idle();

    // ---- Stop, with one sent that's waiting for that: as Send now
    slowPage = await slow();
    await send("Do this instead");
    await waited();
    await page.waitForTimeout(500);
    await page.locator('.composer button[aria-label="Stop"]').click();
    check((await until(() => slowPage.gone, 6000)) && (await says("Answered: Do this instead")), at("Stop, with one sent and not yet taken in, cuts the call, and it's answered"), await log.innerText());
    await idle();

    // ---- Send now, as it writes
    await send(WRITES_SLOWLY);
    check(await says(HALF), at("half a sentence written"));
    await send("Never mind", LATER);
    await send("And after that", LATER);
    await until(async () => (await queued()) === 2);
    const one = log.locator(".queued-row", { hasText: "Never mind" });
    await one.hover();
    await one.getByRole("button", { name: "Send now", exact: true }).click();
    check((await says("Answered: Never mind")) && (await log.getByText(HALF, { exact: true }).count()) === 1, at("one message's Send now cuts it off as it writes, what it had written kept"), await log.innerText());
    check(await says("Answered: And after that"), at("and sends it alone: the other goes once the turn's ended"), await log.innerText());
    await idle();

    // ---- Stop, with a message queued: as Send now
    slowPage = await slow();
    await send("Stop and do this", LATER);
    await until(async () => (await queued()) === 1);
    await page.locator('.composer button[aria-label="Stop"]').click();
    check((await until(() => slowPage.gone, 6000)) && (await says("Answered: Stop and do this")), at("Stop with a message queued cuts what it's doing, and it's answered"), await log.innerText());
    await idle();

    // ---- sent now, as it waits on an answer
    if (real && !named) {
      await send(ASKS);
      const question = log.getByText("Which one?", { exact: true }).first();
      await question.waitFor();
      await send("Never mind that", LATER);
      await until(async () => (await queued()) === 1);
      check(await question.isVisible(), at("⌘↩'s message leaves its question up"));
      await sendAll.click();
      check((await says("Answered: Never mind that")) && (await until(async () => (await page.evaluate(async () => (await window.api.getState()).requests.length)) === 0, 3000)), at("sent now, it puts the question away, and is answered"), await log.innerText());
      await idle();
    }

    // ---- and it goes on as ever, knowing all of it
    await send("All good");
    check(await says("Answered: All good"), at("the next message is answered as ever"), await log.innerText());
    await idle();
    if (real) {
      const whole = model.asks.at(-1).map(([, words]) => words).join("\n");
      const order = ["Also check refunds", "First thing", "Second thing", "Already sent", "Then this", "Do this instead", "Never mind", "And after that", "Stop and do this", "All good"].map((text) => whole.indexOf(`«${text}»`));
      check(order.every((place, i) => place >= 0 && (i === 0 || place > order[i - 1])), at("its model has every message, once sent, in order"), model.asks.at(-1));
      const itsOwn = model.asks.at(-1).filter(([who]) => who === "assistant").map(([, words]) => words);
      check(!itsOwn.some((words) => /No response requested/.test(words)), at("and never a reply it didn't write (Claude Code's \"No response requested.\", as a reply's stopped and gone on from)"), itsOwn);
      check(whole.includes(HALF), at("and knows the half a sentence the user saw"), model.asks.at(-1));
    } else {
      const steered = told().flatMap((m) => m.steered ?? []);
      check(steered.join() === (waits ? "" : "Also check refunds,Already sent,Do this instead"), at(waits ? "never sent a message as its turn went" : "steered the way it takes one"), steered);
      const line = told().filter((m) => /^session\/(prompt|cancel)$/.test(m.method ?? "")).map((m) => (m.method === "session/cancel" ? "cancel" : (m.params.prompt.map((p) => p.text).join(" ").match(/«[^»]+»/g) ?? []).join("")));
      check(!told().some((m) => m.broke) && !line.some((words, i) => words === "cancel" && !line[i + 1]), at("each turn cut was cancelled, then sent what cut it"), line);
    }
    if (real && !named) await once({ at, model, page, log, box, send, says, idle, queued, sendAll });
    check(errors.length === 0, at("no error in the page"), errors);
  } finally {
    await app.close();
    model.close();
  }
}

(async () => {
  // Named by its whole name, each word an argument of its own or not.
  const names = only.length ? Object.keys(KINDS).filter((name) => only.includes(name) || only.join(" ") === name) : ALL;
  assert.ok(names.length > 0, `no such part; there's ${Object.keys(KINDS).join(", ")}`);
  for (const name of names) await kind(name);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
