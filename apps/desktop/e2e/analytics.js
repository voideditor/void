// Usage data, in the built app, hidden, with a mock model (--mock-ai), sent to a stand-in for PostHog here (never PostHog
// itself): VOID_ANALYTICS=1 makes a run from source send, to VOID_ANALYTICS_HOST. The first run sends app_opened
// (first_open), signed out, from a random ID kept in analytics.json, with no person profile; signed in (the stand-in
// account), the account's person ($identify: its email, and the install's ID merged in), then the rest by the account's ID:
// getting started done, a project added, a chat made in a new worktree, its reply, a message sent to it, a pane chosen from a
// new tab, then a session made from the board's box, moved and reordered, and a bot's run, neither with a name given.
// None says what was typed, a name or a path, and only $identify the email. A pane or a status that isn't one is sent
// nowhere. A reply that fails says why, and one with no provider that it never started, as a reason of the app's own, never the
// error's words. Settings › Toggles › Analytics, Share
// till it's set to Don’t share, then sends nothing more, then or the next time the app opens (not even app_opened); at
// Share again, it does, and an install opened before sends first_open false.
// Usage: node e2e/analytics.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "analytics");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "secret-repo");
const OUT = path.join(TMP, "shots");
const EMAIL = "someone@example.com";
const PROMPT = "Rename the hidden-orchid module";
const FOLLOWUP = "Then bring back the velvet-falcon tests";
const SECOND = "Check the copper-violet module";
const RUN = "Check the indigo-sparrow tests";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, BIN, REPO, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Secret\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: REPO, env });

// The stand-in for PostHog: every batch it's sent, its events kept in order.
const events = [];
const bodies = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = Buffer.concat(chunks);
    const encoding = `${req.headers["content-encoding"] ?? ""}`;
    if (encoding.includes("gzip")) body = zlib.gunzipSync(body);
    else if (encoding.includes("deflate")) body = zlib.inflateSync(body);
    const text = body.toString("utf8");
    bodies.push({ url: req.url, text, token: `${req.headers.authorization ?? ""}`.replace(/^Bearer /, "") });
    try {
      const parsed = JSON.parse(text);
      for (const e of parsed.batch ?? [parsed]) events.push(e);
    } catch {}
    // As PostHog's capture API answers: each event's result, by its ID; none listed, all taken.
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ results: {} }));
  });
});

const launch = async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_ANALYTICS: "1", VOID_ANALYTICS_HOST: `http://127.0.0.1:${server.address().port}` },
  });
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 800));
  return { app, page, logs };
};
const shot = async (app, name) => {
  if (!PREFIX) return;
  await sleep(300);
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
  fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
};
const names = (list) => list.map((e) => e.event);
const props = (e) => Object.fromEntries(Object.entries(e.properties).filter(([k]) => !k.startsWith("$") && k !== "arch"));
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "analytics.json"), "utf8"));
// Step 3, AI connections (plugins/ConnectStep.tsx), where the app has it: gone past with nothing brought over, to the app.
const pastConnections = async (page) => {
  const at = await until(() => page.evaluate(() => (document.querySelector(".welcome-connections") ? "connections" : document.querySelector(".sidebar") ? "app" : null)));
  if (at !== "connections") return;
  const step = page.locator(".welcome-connections");
  const ticked = step.locator('[role="checkbox"][aria-checked="true"], input[type="checkbox"]:checked');
  for (let i = 0; i < 50 && (await ticked.count()) > 0; i++) await ticked.first().click();
  await step.getByRole("button", { name: "Continue", exact: true }).click();
};
const openToggles = async (page) => {
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
  // A switch (docs/design.md, On or off): on, it shares (Share, as this test calls it); off, its privacy mode (Don’t share).
  const toggle = page.locator('.page.settings button.switch[aria-label="Analytics"]');
  await toggle.waitFor();
  const shown = async () => ((await toggle.getAttribute("data-state")) === "checked" ? "Share" : "Don’t share");
  return {
    shown,
    pick: async (name) => {
      if ((await shown()) !== name) await toggle.click();
    },
  };
};

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));

  // ---- the first run: everything done is sent, once it quits if not before
  let id;
  let user;
  {
    const { app, page, logs } = await launch();
    // Getting started: logged in (the stand-in account), GitHub signed in already (the stand-in CLI), AI connections gone past.
    await page.waitForSelector(".welcome");
    // It opens on signing up: Log in, under the form.
    await page.locator(".welcome").getByRole("button", { name: "Log in", exact: true }).click();
    await page.locator(".welcome").getByRole("button", { name: "Forgot password?", exact: true }).waitFor();
    await page.locator('.welcome input[placeholder="Email"]').fill(EMAIL);
    await page.locator('.welcome input[placeholder="Password"]').fill("a-good-password");
    await page.locator(".welcome").getByRole("button", { name: "Continue", exact: true }).click();
    await pastConnections(page);
    await page.waitForSelector(".sidebar");
    const { projectId } = await page.evaluate((dir) => window.api.addProject(dir), REPO);
    const { threadId } = await page.evaluate(({ projectId, text }) => window.api.createThread({ projectId, worktreePath: null, text }), { projectId, text: PROMPT });
    // These calls bypass the composer, so request each reply as the window would.
    await page.evaluate((id) => window.api.reply(id), threadId);
    const answers = (id) => Promise.all([window.api.getState(), window.api.readChat(id)]).then(([s, chat]) =>
      s.replying.includes(id) || !chat ? -1 : chat.messages.filter((m) => m.role === "assistant").length,
    );
    check(!!(await until(async () => (await page.evaluate(answers, threadId)) > 0, 30000)), "the chat's first reply came and ended");
    // A message sent to it, and the reply to that ending: a second answer, and nothing replying.
    const first = await page.evaluate(answers, threadId);
    await page.evaluate(({ threadId, text }) => window.api.sendMessage(threadId, text, []), { threadId, text: FOLLOWUP });
    await page.evaluate((id) => window.api.reply(id), threadId);
    check(!!(await until(async () => (await page.evaluate(answers, threadId)) > first, 30000)), "the follow-up's reply came and ended");
    // A pane, from a new tab beside the chat (its task's, opened from the project's Kanban, which its row in the sidebar
    // opens).
    await page.locator(".tree .row-main", { hasText: "secret-repo" }).click();
    await page.locator(".kanban .task-row").click();
    await page.locator(".thread-composer [role=textbox]").waitFor();
    if ((await page.locator('.panel-toggles button[aria-label="Side panel"][aria-pressed="true"]').count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
    await openByHand(page);
    await page.locator(".side-new-option", { hasText: "Changes" }).click();
    await shot(app, "first-run");

    // A session from the board's box (it has no name to give one), ⌘↩: the board stays.
    await page.locator(".page-title .crumb").click();
    const box = page.locator(".kanban .composer [role=textbox]");
    await box.fill(SECOND);
    await box.press("Meta+Enter");
    const boxed = await until(() => page.evaluate(async (first) => (await window.api.getState()).threads.find((t) => t.id !== first)?.id, threadId), 20000);
    check(boxed && (await until(async () => (await page.evaluate(answers, boxed)) > 0, 30000)), "the box's chat was made and answered");
    await page.evaluate(async ({ first, boxed, dir }) => {
      // A no-op (a new session's in progress already), then two actual moves. Two ranks set at once are one reorder.
      await window.api.setStatus(boxed, "in_progress");
      await window.api.setStatus(boxed, "todo");
      await window.api.setStatus(boxed, "in_progress");
      await window.api.setTaskRanks([]);
      await window.api.setTaskRanks([{ id: first, rank: "a0" }, { id: boxed, rank: "a1" }]);
      // Never forward arbitrary values from the page, even when the other status is valid.
      await window.api.trackPane(dir);
      await window.api.trackComposerStatus(dir, "done");
      await window.api.trackComposerStatus("todo", dir);
    }, { first: threadId, boxed, dir: REPO });
    const run = await page.evaluate(async ({ projectId, text }) => {
      const botId = crypto.randomUUID();
      await window.api.addBot({ id: botId, projectId, name: "Amber lynx", instructions: text });
      return (await window.api.runBot(botId)).threads.find((t) => t.botId === botId)?.id ?? null;
    }, { projectId, text: RUN });
    check(run && (await until(async () => (await page.evaluate(answers, run)) > 0, 30000)), "a bot's run was made and answered");
    check(logs.length === 0, "no errors", logs);
    await app.close();
    id = saved().id;
    user = JSON.parse(fs.readFileSync(path.join(DATA, "fake-account.json"), "utf8")).user.id;

    check(typeof id === "string" && /^[0-9a-f-]{36}$/.test(id) && saved().privacy === false && saved().merged === user, "a random ID for the install, kept with sharing on (as it is unless turned off), merged into the account's person (analytics.json)", saved());
    check(
      JSON.stringify(names(events)) === JSON.stringify([
        "app_opened", "$identify", "welcome_completed", "project_added", "chat_created", "reply_finished", "message_sent", "reply_finished", "pane_opened",
        "chat_created", "reply_finished", "board_status_changed", "board_status_changed", "board_task_reordered",
        "chat_created", "reply_finished",
      ]),
      "each action in order, with just the two status changes and one reorder for two ranks",
      names(events),
    );
    const person = events.find((e) => e.event === "$identify");
    check(person?.distinct_id === user && person.properties.$set?.email === EMAIL && person.properties.$anon_distinct_id === id, "$identify: the account's ID, its email, and the install's ID merged into it", person);
    const by = (name, i = 0) => events.filter((e) => e.event === name)[i];
    check(JSON.stringify(props(by("app_opened"))) === JSON.stringify({ first_open: true }), "app_opened: a first open", props(by("app_opened")));
    check(JSON.stringify(props(by("welcome_completed"))) === "{}", "welcome_completed: nothing more (not the email)", props(by("welcome_completed")));
    check(JSON.stringify(props(by("project_added"))) === JSON.stringify({ how: "existing_folder" }), "project_added: an existing folder", props(by("project_added")));
    const made = events.filter((e) => e.event === "chat_created").map(props);
    check(
      JSON.stringify(made) === JSON.stringify([false, false, false].map((has_custom_title) => ({ new_worktree: true, with_files: false, has_custom_title }))),
      "chat_created: no name typed, so none counts: not an automatic name, or a bot's run's",
      made,
    );
    const changes = events.filter((e) => e.event === "board_status_changed").map(props);
    check(
      JSON.stringify(changes) === JSON.stringify([
        { source: "board", from_status: "in_progress", to_status: "todo" },
        { source: "board", from_status: "todo", to_status: "in_progress" },
      ]),
      "board_status_changed: saved moves, not choosing the same status",
      changes,
    );
    check(JSON.stringify(props(by("board_task_reordered"))) === "{}", "board_task_reordered: no extra properties", props(by("board_task_reordered")));
    const reply = props(by("reply_finished"));
    check(reply.provider === "anthropic" && typeof reply.model === "string" && reply.model.startsWith("claude-") && reply.outcome === "done" && reply.steps >= 1 && Number.isInteger(reply.seconds), "reply_finished: the provider and its listed model, done, its steps and seconds", reply);
    check(JSON.stringify(props(by("message_sent"))) === JSON.stringify({ kind: "message", with_files: false }), "message_sent: a follow-up, no files", props(by("message_sent")));
    check(JSON.stringify(events.filter((e) => e.event === "pane_opened").map((e) => e.properties.pane)) === JSON.stringify(["changes"]), "pane_opened: Changes from a new tab", events.filter((e) => e.event === "pane_opened").map(props));
    const tracked = events.filter((e) => e.event !== "$identify");
    const [opened, ...theirs] = tracked;
    check(
      opened.distinct_id === id && opened.options?.process_person_profile === false && theirs.every((e) => e.distinct_id === user && e.options?.process_person_profile !== false),
      "signed out, app_opened the install's, with no person of its own; signed in, every event the account's, to its person",
      tracked.map((e) => [e.event, e.distinct_id, e.options]),
    );
    check(
      tracked.every((e) => e.properties.$app_version === require("../package.json").version && typeof e.properties.$os === "string" && typeof e.properties.$os_version === "string" && e.properties.arch === process.arch),
      "every event: the app's version, the system and the chip",
      tracked.map((e) => e.properties),
    );
    check(bodies.length > 0 && bodies.every((b) => b.token.startsWith("phc_")), "sent with the project's public token", bodies.map((b) => b.token.slice(0, 4)));
    const all = bodies.map((b) => b.text).join("\n");
    const leaks = [PROMPT, FOLLOWUP, SECOND, RUN, "Amber lynx", threadId, boxed, run, "hidden-orchid", "velvet-falcon", "secret-repo", WORK, os.homedir(), os.userInfo().username].filter((s) => all.includes(s));
    const emailed = tracked.filter((e) => JSON.stringify(e).includes(EMAIL)).map((e) => e.event);
    check(leaks.length === 0 && emailed.length === 0, "nothing typed, no name or path in anything sent, and the email only on the account's person", { leaks, emailed });
  }

  // ---- Analytics, set to Don’t share: nothing more, then or the next time
  {
    const before = events.length;
    const { app, page, logs } = await launch();
    await page.waitForSelector(".sidebar");
    const analytics = await openToggles(page);
    check((await analytics.shown()) === "Share", "Settings › Toggles › Analytics, at Share");
    await shot(app, "sharing-on");
    await analytics.pick("Don’t share");
    await until(() => saved().privacy === true);
    check(saved().privacy === true && saved().id === id, "set to Don’t share, it's kept (the same ID)", saved());
    await until(() => events.length > before, 5000);
    await shot(app, "sharing-off");
    // What was sent before it was turned off is there: this run's app_opened, signed in from the start.
    const sent = events.slice(before);
    check(
      JSON.stringify(names(sent)) === JSON.stringify(["$identify", "app_opened"]) && sent[0].properties.$anon_distinct_id === undefined && sent[1].distinct_id === user && sent[1].properties.first_open === false,
      "what came before it was turned off was sent as it did: the account's person (the install's ID merged already), app_opened by the account's ID, not a first open",
      sent.map((e) => [e.event, e.distinct_id, e.properties.$anon_distinct_id ?? null]),
    );
    const at = events.length;
    await page.keyboard.press("Escape");
    await page.evaluate(() => window.api.trackPane("files"));
    const [project] = await page.evaluate(() => window.api.getState().then((s) => s.projects.map((p) => p.id)));
    await page.evaluate(async (projectId) => {
      await window.api.trackComposerExpanded();
      await window.api.trackComposerStatus("in_progress", "todo");
      const { threadId } = await window.api.createThread({ projectId, worktreePath: null, text: "Quiet one", title: "Private title" });
      await window.api.setStatus(threadId, "backlog");
      await window.api.setTaskRanks([{ id: threadId, rank: "a2" }]);
    }, project);
    check(logs.length === 0, "no errors", logs);
    await app.close();
    check(events.length === at, "after it, nothing: not a pane, a chat, nor the quit's flush", names(events.slice(at)));
  }
  {
    const at = events.length;
    const { app, page, logs } = await launch();
    await page.waitForSelector(".sidebar");
    await sleep(500);
    const analytics = await openToggles(page);
    check((await analytics.shown()) === "Don’t share", "opened again, it's still at Don’t share");
    await page.evaluate(() => window.api.trackPane("terminal"));
    await sleep(300);
    // At Share again: it sends from then on.
    await analytics.pick("Share");
    await until(() => saved().privacy === false);
    await page.evaluate(() => window.api.trackPane("browser"));
    check(logs.length === 0, "no errors", logs);
    await app.close();
    check(
      JSON.stringify(events.slice(at).map((e) => [e.event, e.properties.pane ?? null, e.distinct_id === user])) === JSON.stringify([["$identify", null, true], ["pane_opened", "browser", true]]),
      "opened at Don’t share: no app_opened, nor a pane; at Share again, the next pane's sent, the account's",
      events.slice(at).map((e) => [e.event, e.properties.pane ?? null, e.distinct_id]),
    );
  }

  // ---- a reply that fails, and one that never starts: why, never in the error's words
  {
    const at = events.length;
    const { app, page, logs } = await launch();
    await page.waitForSelector(".sidebar");
    const projectId = await page.evaluate(() => window.api.getState().then((s) => s.projects[0].id));
    const failing = (text) => page.evaluate(async ({ projectId, text }) => {
      const { threadId } = await window.api.createThread({ projectId, worktreePath: null, text });
      await window.api.reply(threadId).catch(() => {});
      return threadId;
    }, { projectId, text });
    const failed = (id) => until(() => page.evaluate((id) => window.api.getState().then((s) => !s.replying.includes(id) && !!s.threads.find((t) => t.id === id)?.failed), id), 30000);
    check(await failed(await failing("fail")), "a reply failed");
    await page.evaluate(() => window.api.disconnectProvider("anthropic"));
    check(await failed(await failing("Hello")), "a reply with no provider never started");
    check(logs.length === 0, "no errors", logs);
    await app.close();
    const sent = events.slice(at);
    const { seconds, steps, model, ...finished } = props(sent.find((e) => e.event === "reply_finished") ?? { properties: {} });
    check(JSON.stringify([finished.provider, finished.outcome, finished.reason]) === JSON.stringify(["anthropic", "error", "other"]), "reply_finished: failed, and its reason", finished);
    check(JSON.stringify(sent.filter((e) => e.event === "reply_not_started").map(props)) === JSON.stringify([{ reason: "no_provider" }]), "reply_not_started: no provider, and nothing finished for it", names(sent));
    check(sent.filter((e) => e.event === "reply_finished").length === 1 && !JSON.stringify(sent).includes("mock request"), "none of the error's words", names(sent));
  }

  server.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
