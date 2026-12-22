// A turn's edits (docs/design.md, A turn's edits): a reply whose turn changed files in its chat's worktree ends with a block of
// them (how many, their lines; a row each, New or Deleted where so), kept on it as two checkpoints, the second a commit on the
// first. A turn that changes nothing, or changes a file and puts it back, has none; what git brings in as it goes (a branch
// merged) isn't its edits, nor are files ignored since. A file picked opens Changes beside the chat on the turn's diff ("This
// turn", always in its picker), at that file. Undo, asked first, puts back what the turn changed and nothing else
// (a change since to another line stays), and the agent's told with the next message; where a line it touched has changed
// since, nothing's put back and it says which file. Undo's off while a reply goes in the chat, and where another chat
// replied in the same worktree as the turn went. Turns that reports set going (no one's words between) carry the edits
// before them on: one block, under the last. Driven through the built app, hidden, --mock-ai, in a real git worktree.
// Usage: node e2e/turn-edits.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "turn-edits");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "main");
const REPO = path.join(WORK, "demo");
/** The Reports chat's worktree, a task of its own on the board. */
const REPORTS_TREE = path.join(WORK, "reports");
/** The Resumed chat's, whose turns reports set going. */
const RESUMED_TREE = path.join(WORK, "resumed");
const HOME = path.join(WORK, "home");
const MODELS = path.join(WORK, "models.json");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, path.join(MAIN, "src"), HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const LINES = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n";
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
fs.writeFileSync(path.join(MAIN, "src", "a.ts"), LINES);
fs.writeFileSync(path.join(MAIN, "src", "b.ts"), "export const b = 1;\n");
fs.writeFileSync(path.join(MAIN, "src", "gone.ts"), "export const gone = true;\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO], ["worktree", "add", "-q", "-b", "reports", REPORTS_TREE], ["worktree", "add", "-q", "-b", "resumed", RESUMED_TREE]]) execFileSync("git", args, { cwd: MAIN, env });
// A branch 30 files ahead, for a turn to merge.
for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(MAIN, "src", `theirs${i}.ts`), "export {};\n");
for (const args of [["checkout", "-qb", "ahead"], ["add", "."], ["commit", "-qm", "ahead"], ["checkout", "-q", "main"]]) execFileSync("git", args, { cwd: MAIN, env });
const git = (...args) => execFileSync("git", args, { cwd: REPO, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
fs.writeFileSync(
  MODELS,
  JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", npm: "@ai-sdk/anthropic", env: ["ANTHROPIC_API_KEY"], models: { "claude-opus-5-5": { id: "claude-opus-5-5", name: "Claude Opus 5.5", tool_call: true, release_date: "2026-01-01", limit: { context: 1000000, output: 8000 } } } } }),
);
// The task's chat in the worktree, and another chat there (the same worktree's), each with an exchange from before.
const at = Date.now() - 600_000;
const CHAT = randomUUID();
const OTHER = randomUUID();
const said = (text) => ({ type: "text", text, state: "done" });
for (const [id, title, when] of [[CHAT, "Edits", at], [OTHER, "Other", at + 10]]) {
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({
      id, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title, model: "claude-opus-5-5", createdAt: when, updatedAt: when, readAt: when,
      messages: [
        { id: randomUUID(), role: "user", text: "Hello (quiet)", createdAt: when },
        { id: randomUUID(), role: "assistant", text: "Noted.", parts: [{ type: "step-start" }, said("Noted.")], createdAt: when + 1 },
      ],
    }),
  );
}
// A chat whose turns reports set going, no one's words between: one block for them all, under the last (Resumed).
const RESUMED = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${RESUMED}.json`),
  JSON.stringify({
    id: RESUMED, projectId: "p-demo", worktreePath: RESUMED_TREE, worktreeLabel: "resumed", title: "Resumed", model: "claude-opus-5-5", createdAt: at + 30, updatedAt: at + 30, readAt: at + 30,
    messages: [
      { id: randomUUID(), role: "user", text: "Hello (quiet)", createdAt: at + 30 },
      { id: randomUUID(), role: "assistant", text: "Noted.", parts: [{ type: "step-start" }, said("Noted.")], createdAt: at + 31 },
    ],
  }),
);
// A chat saved before (an earlier version's) with two turns that each changed files, a background command's report between
// them: each turn's block under its own reply, where the report would otherwise have joined them under the first
// (backgroundReports.ts groupReports).
const REPORTS = randomUUID();
const PIECES = { first: randomUUID(), report: randomUUID(), second: randomUUID() };
const turnEdits = (files) => ({ from: "0".repeat(40), to: "1".repeat(40), files, count: files.length, added: files.length, removed: files.length });
fs.writeFileSync(
  path.join(DATA, "threads", `${REPORTS}.json`),
  JSON.stringify({
    id: REPORTS, projectId: "p-demo", worktreePath: REPORTS_TREE, worktreeLabel: "reports", title: "Reports", model: "claude-opus-5-5", createdAt: at + 20, updatedAt: at + 20, readAt: at + 20,
    messages: [
      { id: randomUUID(), role: "user", text: "Fix a (quiet)", createdAt: at + 20 },
      { id: PIECES.first, role: "assistant", text: "Fixed a.", parts: [{ type: "step-start" }, said("Fixed a.")], createdAt: at + 21, edits: turnEdits([{ path: "src/a.ts", status: "modified", added: 1, removed: 1 }]) },
      { id: PIECES.report, role: "user", text: '[agent report] Background command "npm test" finished (exit code 0)\nok', createdAt: at + 22 },
      { id: PIECES.second, role: "assistant", text: "Fixed b.", parts: [{ type: "step-start" }, said("Fixed b.")], createdAt: at + 23, edits: turnEdits(["a", "b", "c", "d", "e", "f"].map((name) => ({ path: `src/${name}.ts`, status: "modified", added: 1, removed: 1 }))) },
    ],
  }),
);
const saved = (id = CHAT) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const lastReply = (id = CHAT) => saved(id).messages.filter((m) => m.role === "assistant").at(-1);
const file = (name) => (fs.existsSync(path.join(REPO, name)) ? fs.readFileSync(path.join(REPO, name), "utf8") : null);
const write = (name, text) => fs.writeFileSync(path.join(REPO, name), text);
const bash = (command) => `/tool bash ${JSON.stringify({ command })}`;
const refs = () => git("for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${CHAT}`).split("\n").filter(Boolean);

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: MODELS } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Edits"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Edits");
  await page.locator(".thread-composer textarea").waitFor();

  const replying = (thread = CHAT) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), thread);
  const settled = (count, id = CHAT) => until(async () => saved(id).messages.length === count && saved(id).messages.at(-1).role === "assistant" && !(await replying(id)), 30000);
  /** Sends `text`, waiting for its reply, saved. */
  const ask = async (text) => {
    const count = saved().messages.length + 2;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await settled(count);
  };
  const shown = () => page.locator(".messages:not([hidden])");
  const blocks = () => shown().locator(".turn-edits");
  const block = (i) => blocks().nth(i);
  const rows = (i) => block(i).locator(".turn-edits-file").evaluateAll((els) => els.map((el) => ({ path: el.dataset.path, tag: el.querySelector(".count")?.textContent ?? null, lines: el.querySelector(".line-counts")?.textContent ?? "" })));
  const undo = async (i) => {
    await block(i).locator('button[aria-label="Undo edits"]').click();
    await page.locator(".alert").waitFor({ timeout: 3000 });
    const asked = await page.evaluate(() => ({ title: document.querySelector(".alert .alert-title")?.textContent, text: document.querySelector(".alert .alert-description")?.textContent, buttons: [...document.querySelectorAll(".alert .alert-buttons button")].map((b) => b.textContent) }));
    await page.locator(".alert").getByRole("button", { name: "Undo", exact: true }).click();
    return asked;
  };

  // ---- a turn that edits, adds and deletes files: its block under its reply, kept on it as two checkpoints
  await ask(bash("perl -pi -e 's/^two$/TWO/' src/a.ts && printf 'export const fresh = 1;\\n' > src/new.ts && rm src/gone.ts"));
  const first = lastReply();
  const start = saved().messages.filter((m) => m.role === "user").at(-1).checkpoint;
  check(
    !!first.edits && first.edits.from === start && /^[0-9a-f]{40}$/.test(first.edits.to) && git("rev-parse", `${first.edits.to}^`) === start && refs().includes(`refs/void/checkpoints/${CHAT}/${first.edits.to}`),
    "a turn that changed files keeps them on its reply: where it began (its message's checkpoint) and a checkpoint on it as it ended, kept by a ref",
    first.edits,
  );
  check(
    same(first.edits?.files, [
      { path: "src/a.ts", status: "modified", added: 1, removed: 1 },
      { path: "src/gone.ts", status: "deleted", added: 0, removed: 1 },
      { path: "src/new.ts", status: "added", added: 1, removed: 0 },
    ]) && first.edits.count === 3 && first.edits.added === 2 && first.edits.removed === 2 && !first.edits.shared,
    "its files: each, how it changed and its lines, and all of them told",
    first.edits,
  );
  await blocks().first().waitFor({ timeout: 5000 });
  check((await block(0).locator(".turn-edits-title").textContent()) === "3 files changed" && (await block(0).locator(".turn-edits-head .line-counts").textContent()) === "+2−2", "its block, under its reply: 3 files changed, +2 −2", await block(0).textContent());
  check(same(await rows(0), [{ path: "src/a.ts", tag: null, lines: "+1−1" }, { path: "src/gone.ts", tag: "Deleted", lines: "−1" }, { path: "src/new.ts", tag: "New", lines: "+1" }]), "a row each: New and Deleted where so, its lines", await rows(0));
  check(
    (await page.evaluate(() => document.querySelector(".messages:not([hidden]) .reply:has(.turn-edits) > :last-child")?.classList.contains("turn-edits"))) === true,
    "the block is the reply's last part, after its words",
  );

  // ---- a turn that changes nothing, and one that changes a file and puts it back: none
  const before = refs();
  await ask("Hello again (quiet)");
  check(!lastReply().edits && (await blocks().count()) === 1, "a turn that changed nothing has no block", lastReply());
  await ask(bash("printf 'x' >> src/b.ts && git checkout -- src/b.ts"));
  check(!lastReply().edits && (await blocks().count()) === 1, "a turn that changed a file and put it back has none either", lastReply().edits);
  // Each turn's, as it began: one, when both began alike in the same second (the same commit: a fast Mac's, CI's).
  const added = refs().filter((ref) => !before.includes(ref)).sort();
  const began = [...new Set(saved().messages.filter((m) => m.role === "user").slice(-2).map((m) => `refs/void/checkpoints/${CHAT}/${m.checkpoint}`))].sort();
  check(added.length > 0 && same(added, began), "and no checkpoint is kept as either ended (only as each began)", { added, began });

  // The entire body, including the separator and padding, goes away. View changes is independent of disclosure.
  const toggle = block(0).locator(".turn-edits-toggle");
  await toggle.click();
  check(await block(0).evaluate((el) => !el.querySelector(".turn-edits-files") && el.clientHeight === el.querySelector(".turn-edits-head").offsetHeight), "collapsed edits are exactly the header");
  await block(0).getByRole("button", { name: "View changes" }).click();
  const opened = await until(() =>
    page.evaluate(() => {
      const bar = document.querySelector('.side .review-bar button[aria-label="Changes shown"]')?.textContent;
      const names = [...document.querySelectorAll(".side-body .changed-file .changed-file-name")].map((n) => n.textContent);
      return bar?.includes("This turn") && names.length === 3 ? { bar, names } : null;
    }),
  );
  check(!!opened && same(opened.names, ["a.ts", "gone.ts", "new.ts"]), "View changes opens just this turn", opened);
  check((await toggle.getAttribute("aria-expanded")) === "false", "viewing the diff leaves the card collapsed");
  await toggle.click();
  await block(0).locator('.turn-edits-file[data-path="src/a.ts"]').click();
  const atTop = await until(() =>
    page.evaluate(() => {
      const changes = document.querySelector(".side-body .changes");
      const a = [...(changes?.querySelectorAll(".changed-file") ?? [])].find((f) => f.querySelector(".changed-file-name")?.textContent === "a.ts");
      return !!a && a.querySelector(".diff")?.textContent.includes("TWO") && Math.abs(a.getBoundingClientRect().top - changes.getBoundingClientRect().top) <= 1;
    }),
  );
  check(atTop, "gone to that file: at the top of the changes, its lines drawn");

  // ---- This turn's always in Changes' picker: switched off it, it's there to come back to
  const picker = page.locator('.side .review-bar button[aria-label="Changes shown"] .pill-label');
  const pick = async (label) => {
    await picker.click();
    await page.locator(".menu .menu-item", { hasText: label }).click();
    await page.locator(".menu").waitFor({ state: "detached" });
  };
  /** Changes shows `label`'s files, named so. */
  const shows = (label, names) => until(async () => (await picker.textContent()) === label && same(await page.locator(".side-body .changed-file .changed-file-name").allTextContents(), names), 5000);
  await pick("Uncommitted");
  check(await until(async () => (await picker.textContent()) === "Uncommitted"), "another scope picked: This turn left", await picker.textContent());
  await pick("This turn");
  check(await shows("This turn", ["a.ts", "gone.ts", "new.ts"]), "and picked again, the same turn's changes are back", await picker.textContent());

  // ---- Undo: asked first, the turn's edits put back, a change since to another line kept; Undone; the agent told, once
  write("src/a.ts", file("src/a.ts").replace("eight", "EIGHT (mine)"));
  const asked = await undo(0);
  check(asked.title === "Undo 3 files?" && asked.text === "This will revert the files as they were before the change." && same(asked.buttons.slice(-2), ["Cancel", "Undo"]),
    "Undo asks first: Undo 3 files?, This will revert the files as they were before the change., Cancel, Undo", asked);
  await block(0).locator(".turn-edits-undone").waitFor({ timeout: 5000 });
  await until(() => lastReplyWith((m) => m.edits?.to === first.edits.to)?.edits.undoneAt);
  check(file("src/a.ts") === LINES.replace("eight", "EIGHT (mine)") && file("src/new.ts") === null && file("src/gone.ts") === "export const gone = true;\n", "undone: what the turn changed put back (an edited line, a file added, one deleted), a change since to another line kept", { a: file("src/a.ts"), fresh: file("src/new.ts"), gone: file("src/gone.ts") });
  check(typeof lastReplyWith((m) => m.edits?.to === first.edits.to)?.edits.undoneAt === "number", "its edits saved undone");
  check((await block(0).locator('button[aria-label="Undo edits"]').count()) === 0 && (await block(0).getAttribute("data-undone")) === "", "the block says Undone where Undo was");
  await ask("What changed?");
  const told = lastReply().text;
  check(told.includes("The user undid the edits of one of your earlier turns: src/a.ts, src/gone.ts, src/new.ts are back as before it."), "the agent's told, with the next message it gets", told.slice(0, 400));
  await ask("And now?");
  check(!lastReply().text.includes("undid"), "once: not with the message after", lastReply().text.slice(0, 200));

  // ---- where a line the turn touched has changed since: nothing's put back, and it says which file
  await ask(bash("perl -pi -e 's/^three$/THREE/' src/a.ts && printf 'export const c = 1;\\n' > src/c.ts"));
  check(await shows("This turn", ["a.ts", "c.ts"]), "a newer turn ended: This turn is that one's changes");
  await block(0).getByRole("button", { name: "View changes" }).click();
  check(await shows("This turn", ["a.ts", "gone.ts", "new.ts"]), "and an earlier one's, opened from its card");
  write("src/a.ts", file("src/a.ts").replace("THREE", "3 (mine)"));
  const clash = file("src/a.ts");
  await undo(1);
  const popup = await until(() => page.evaluate(() => document.querySelector(".error-popup")?.textContent ?? null));
  check(!!popup && popup.includes("Couldn’t undo the edits") && popup.includes("src/a.ts has changed since, where this turn edited it."), "a line the turn touched changed since: it says which file", popup);
  check(file("src/a.ts") === clash && file("src/c.ts") === "export const c = 1;\n" && !lastReply().edits?.undoneAt, "and nothing's put back, the turn's other file too", { a: file("src/a.ts"), c: file("src/c.ts") });
  await until(async () => (await block(1).locator('button[aria-label="Undo edits"]').count()) === 1);
  check((await block(1).locator(".turn-edits-undone").count()) === 0, "its block still has Undo");

  // ---- Undo's off while a reply goes in the chat
  const waited = saved().messages.length + 2;
  await page.fill(".thread-composer textarea", bash("sleep 3"));
  await page.press(".thread-composer textarea", "Enter");
  await until(() => replying());
  check((await block(1).locator('button[aria-label="Undo edits"]').getAttribute("aria-disabled")) === "true", "Undo's off while a reply goes");
  await settled(waited);
  check(await until(async () => (await block(1).locator('button[aria-label="Undo edits"]').getAttribute("aria-disabled")) === null), "and on again once it's ended");

  // ---- another chat replying in the same worktree as the turn went: its edits can't be told apart, so Undo's off
  const count = saved().messages.length + 2;
  await page.fill(".thread-composer textarea", bash("sleep 2 && printf 'export const d = 1;\\n' > src/d.ts"));
  await page.press(".thread-composer textarea", "Enter");
  await until(() => replying());
  await page.evaluate(async (id) => {
    await window.api.sendMessage(id, "Meanwhile (quiet)", [], { id: crypto.randomUUID() });
    await window.api.reply(id);
  }, OTHER);
  await settled(count);
  await until(async () => !(await replying(OTHER)), 15000);
  check(lastReply().edits?.shared === true, "a turn another chat replied in the same worktree beside is kept shared", lastReply().edits);
  const shared = blocks().last();
  await shared.waitFor();
  check((await shared.locator('button[aria-label="Undo edits"]').getAttribute("aria-disabled")) === "true", "its Undo's off");

  // ---- a branch 30 files ahead merged as a turn goes, between two edits of its own (the first committed), and a folder it
  // ignores, built before: only the turn's own edits are listed, and put back
  fs.mkdirSync(path.join(REPO, "out"));
  write("out/built.js", "1\n");
  await ask(bash("printf 'export const e = 1;\\n' > src/e.ts && git add src && git commit -qm mine && git merge -q --no-edit ahead && perl -pi -e 's/^one$/ONE/' src/a.ts && echo out/ > .gitignore && echo 2 > out/built.js"));
  check(file("src/theirs0.ts") !== null && same(lastReply().edits?.files.map((f) => f.path), [".gitignore", "src/a.ts", "src/e.ts"]) && lastReply().edits.added === 3, "a branch merged and a folder ignored as a turn goes: its edits are its own alone", lastReply().edits);
  await undo(3);
  await until(() => lastReply().edits?.undoneAt);
  check(file("src/e.ts") === null && file("src/a.ts").startsWith("one\n") && file("src/theirs0.ts") !== null && file("out/built.js") === "2\n", "and Undo puts back those alone, what was merged kept");

  // ---- turns reports set going (no one's words): the edits of all of them, since the message sent, one block under the last;
  // the turn before keeps none. Undo puts back all of it. A change between them that's no turn's: a block each.
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Resumed"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Resumed");
  await page.locator(".thread-composer textarea").waitFor();
  const inResumed = (name) => (fs.existsSync(path.join(RESUMED_TREE, name)) ? fs.readFileSync(path.join(RESUMED_TREE, name), "utf8") : null);
  const resumed = () => saved(RESUMED).messages.filter((m) => m.role === "assistant");
  /** `text` sent to Resumed, waiting till `replies` replies (reports' turns after its own) are saved. */
  const toResumed = async (text, replies = 1) => {
    const count = saved(RESUMED).messages.length + 2 * replies;
    await page.evaluate(async ([id, said]) => {
      await window.api.sendMessage(id, said, [], { id: crypto.randomUUID() });
      await window.api.reply(id);
    }, [RESUMED, text]);
    await settled(count, RESUMED);
  };
  /**
   * A command run in the background (bash's run_in_background), `secs` on printing `calls` (each a "/tool" line, the mock's to
   * call in the turn its report sets going: providers/mock.ts), kept out of the worktree.
   */
  let printed = 0;
  const later = (calls, secs = 2) => {
    const file = path.join(WORK, `calls-${++printed}.txt`);
    fs.writeFileSync(file, `${calls.join("\n")}\n`);
    return `/tool bash ${JSON.stringify({ command: `sleep ${secs}; cat ${file}`, run_in_background: true })}`;
  };
  const kinds = () => saved(RESUMED).messages.slice(2).map((m) => (m.role === "assistant" ? "reply" : m.text.startsWith("[agent report] ") ? "report" : "message"));
  await toResumed([bash("perl -pi -e 's/^two$/TWO/' src/a.ts"), later([bash("printf 'export const fresh = 1;\\n' > src/new.ts"), later([bash("echo checked")])])].join("\n"), 3);
  check(same(kinds(), ["message", "reply", "report", "reply", "report", "reply"]), "a message, then two turns reports set going", kinds());
  const [head, then, last] = resumed().slice(-3);
  const sent = saved(RESUMED).messages.find((m, i) => i >= 2 && m.role === "user").checkpoint;
  check(!head.edits && !then.edits && last.edits?.from === sent && git("rev-parse", `${last.edits.to}^`) === sent &&
    same(last.edits.files.map((f) => f.path), ["src/a.ts", "src/new.ts"]) && last.edits.added === 2 && last.edits.removed === 1,
    "turns reports set going carry the edits since the message on, to the last (one that changed nothing too), the turn before keeping none",
    resumed().slice(-3).map((m) => m.edits ?? null));
  await until(async () => (await blocks().count()) === 1 && (await block(0).locator(".turn-edits-title").textContent()) === "2 files changed", 5000);
  const one = await shown().evaluate((list, id) => [...list.querySelectorAll(".turn-edits")].map((b) => ({ title: b.querySelector(".turn-edits-title")?.textContent, last: b.parentElement?.lastElementChild === b && b.closest(".reply") === [...list.querySelectorAll(".reply")].at(-1), reply: b.closest(".reply")?.dataset.message === id })), head.id);
  check(same(one, [{ title: "2 files changed", last: true, reply: true }]), "one block, the reply's last part (the turns joined under the message's reply)", one);
  await undo(0);
  await until(() => resumed().at(-1).edits?.undoneAt);
  check(inResumed("src/a.ts") === LINES && inResumed("src/new.ts") === null, "Undo puts back all of them", { a: inResumed("src/a.ts"), fresh: inResumed("src/new.ts") });
  // The next message the agent gets says what was undone first (undoNotes.ts): one before the commands.
  await toResumed("Undone (quiet)");
  const had = saved(RESUMED).messages.length;
  const between = toResumed([bash("perl -pi -e 's/^four$/FOUR/' src/a.ts"), later([bash("perl -pi -e 's/^five$/FIVE/' src/a.ts")], 3)].join("\n"), 2);
  await until(async () => saved(RESUMED).messages.length === had + 2 && saved(RESUMED).messages.at(-1).role === "assistant" && !(await replying(RESUMED)), 15000);
  fs.writeFileSync(path.join(RESUMED_TREE, "src", "b.ts"), "export const b = 2;\n");
  await between;
  const [apart, after] = resumed().slice(-2);
  check(apart.edits?.count === 1 && after.edits?.count === 1 && after.edits.files[0]?.path === "src/a.ts" && after.edits.added === 1,
    "a file changed between (no turn's): neither carried on, a block each, the change between in neither", [apart.edits, after.edits]);

  // ---- a report between two turns that each changed files, saved so: each turn's block right under its own reply, the
  // second's under the report's reply, and Undo on each
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Reports"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Reports");
  await until(async () => (await blocks().count()) === 2, 5000);
  const more = block(1).getByRole("button", { name: "2 more files" });
  // Its checkpoints made up, Changes can't read them: just that it's open (no Changes beside this chat before).
  const changes = () => page.evaluate(() => !!document.querySelector('.side .review-bar button[aria-label="Changes shown"]'));
  check((await rows(1)).length === 4 && await more.isVisible() && !(await changes()), "only four rows, with the remaining count");
  await more.click();
  check(await until(changes) && (await rows(1)).length === 4 && await more.isVisible(), "the remaining count opens Changes beside the chat, the card keeping its four");
  const placed = await shown().evaluate((list, ids) => [...list.querySelectorAll(".turn-edits")].map((block) => {
    const reply = block.closest(".reply");
    return { reply: reply?.dataset.message === ids.first ? "first" : reply?.dataset.message === ids.report ? "report" : reply?.dataset.message ?? null, last: reply?.lastElementChild === block, title: block.querySelector(".turn-edits-title")?.textContent ?? null, undo: !!block.querySelector('button[aria-label="Undo edits"]') };
  }), PIECES);
  check(
    same(placed, [
      { reply: "first", last: true, title: "1 file changed", undo: true },
      { reply: "report", last: true, title: "6 files changed", undo: true },
    ]),
    "a background report between two turns that changed files: each turn's edits under its own reply, with Undo, none lost under the first",
    placed,
  );

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);

  function lastReplyWith(test) {
    return saved().messages.find((m) => m.role === "assistant" && test(m));
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
