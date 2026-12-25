// A turn's edits (docs/design.md, A turn's edits): a reply whose turn changed files in its chat's worktree ends with a block of
// them (how many, their lines; a row each, New or Deleted where so), kept on it as two checkpoints, the second a commit on the
// first. A turn that changes nothing, or changes a file and puts it back, has none; what git brings in as it goes (a branch
// merged; a checkout in its checkpoint's second, if after it) isn't its edits, nor are files ignored since. Its head (Modified N
// files) or a file picked opens Changes beside the chat on the turn's diff ("This turn", always in its picker), at
// that file; past four files, "2 more files" opens the whole turn there, the block keeping its four. Turns that reports set going (no one's words between) carry the edits before them on: one block, under the
// last. Driven through the built app, hidden, --mock-ai, in a real git worktree.
// Usage: node e2e/turn-edits.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { fadesOver } = require("./lib/fades");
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
// Git, but its diffs take 2 s while this file's there, as a huge repository's do.
const SLOW = path.join(WORK, "slow");
const GIT = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
fs.writeFileSync(path.join(BIN, "git"), `#!/bin/sh\n[ -f "${SLOW}" ] && case " $* " in *" diff "*) sleep 2 ;; esac\nexec "${GIT}" "$@"\n`, { mode: 0o755 });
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
// The task's chat in the worktree, with an exchange from before.
const at = Date.now() - 600_000;
const CHAT = randomUUID();
const said = (text) => ({ type: "text", text, state: "done" });
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Edits", model: "claude-opus-5-5", createdAt: at, updatedAt: at, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Hello (quiet)", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "Noted.", parts: [{ type: "step-start" }, said("Noted.")], createdAt: at + 1 },
    ],
  }),
);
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
  await page.locator(".thread-composer [role=textbox]").waitFor();

  const replying = (thread = CHAT) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), thread);
  const settled = (count, id = CHAT) => until(async () => saved(id).messages.length === count && saved(id).messages.at(-1).role === "assistant" && !(await replying(id)), 30000);
  /** Sends `text`, waiting for its reply, saved. */
  const ask = async (text) => {
    const count = saved().messages.length + 2;
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    await settled(count);
  };
  const shown = () => page.locator(".messages:not([hidden])");
  const blocks = () => shown().locator(".turn-edits");
  const block = (i) => blocks().nth(i);
  const rows = (i) => block(i).locator(".turn-edits-file").evaluateAll((els) => els.map((el) => ({ path: el.dataset.path, said: [...el.querySelectorAll(".turn-edits-name, .turn-edits-folder")].map((e) => e.textContent).join(" "), tag: el.querySelector(".count")?.textContent ?? null, lines: el.querySelector(".line-counts")?.textContent ?? "" })));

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
    ]) && first.edits.count === 3 && first.edits.added === 2 && first.edits.removed === 2,
    "its files: each, how it changed and its lines, and all of them told",
    first.edits,
  );
  await blocks().first().waitFor({ timeout: 5000 });
  check((await block(0).locator(".turn-edits-title").textContent()) === "Modified 3 files" && (await block(0).locator(".turn-edits-head .line-counts").textContent()) === "+2−2", "its block, under its reply: Modified 3 files, +2 −2", await block(0).textContent());
  // Its name and where it is (Andrew's call, Dec 22: "just put the file name and location").
  check(same(await rows(0), [{ path: "src/a.ts", said: "a.ts src", tag: null, lines: "+1−1" }, { path: "src/gone.ts", said: "gone.ts src", tag: null, lines: "−1" }, { path: "src/new.ts", said: "new.ts src", tag: null, lines: "+1" }]), "a row each: its name, its folder and its lines, never New or Deleted", await rows(0));
  check(
    await block(0).evaluate((el) => {
      const head = el.querySelector(".turn-edits-head");
      return head.querySelector(".turn-edits-open .turn-edits-title") !== null && !el.textContent.includes("See changes") && el.querySelectorAll("[aria-expanded]").length === 1;
    }),
    "its head its words and its arrow, no See changes in it; open from the start",
  );
  // Its arrow right after its words, the sidebar's (`.row-expand`; the user's call, Dec 23): folds its files away and back,
  // opening nothing.
  const arrow = block(0).locator(".turn-edits-head .row-expand");
  const arrowAt = await block(0).evaluate((el) => {
    const title = el.querySelector(".turn-edits-title").getBoundingClientRect();
    const button = el.querySelector(".turn-edits-head .row-expand");
    return { after: Math.round(button.getBoundingClientRect().left - title.right), open: button.getAttribute("aria-expanded"), turned: getComputedStyle(button.querySelector("svg")).rotate };
  });
  check(arrowAt.after >= 0 && arrowAt.after <= 4 && arrowAt.open === "true" && arrowAt.turned === "90deg", "its arrow right after its words, pointing down, its files shown", arrowAt);
  // Pointed at, its head filled, its arrow's too, as pointing at the row it's on (the user's call, Dec 24: "hovering down arrow
  // shouldnt change the default behavior should treat it a if you're hoveing over the row it lives on").
  const headFill = () => block(0).locator(".turn-edits-head").evaluate((el) => getComputedStyle(el).backgroundColor);
  await block(0).locator(".turn-edits-title").hover();
  const onWords = await headFill();
  await arrow.hover();
  const onArrow = await headFill();
  check(onWords !== "rgba(0, 0, 0, 0)" && onArrow === onWords, "pointed at its words or its arrow, its head's filled alike", { onWords, onArrow });
  await page.mouse.move(0, 0);
  const changesShown = () => page.evaluate(() => !!document.querySelector('.side .review-bar button[aria-label="Changes shown"]'));
  const shownBefore = await changesShown();
  await arrow.click();
  check(await until(async () => (await rows(0)).length === 0, 3000) && (await arrow.getAttribute("aria-expanded")) === "false" && (await changesShown()) === shownBefore, "the arrow folds its files away, opening nothing", await rows(0));
  await arrow.click();
  check(await until(async () => (await rows(0)).length === 3, 3000) && (await arrow.getAttribute("aria-expanded")) === "true", "and back", await rows(0));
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

  // Its head, anywhere on it, opens just this turn's changes; its files stay listed.
  await block(0).locator(".turn-edits-head").click();
  const opened = await until(() =>
    page.evaluate(() => {
      const bar = document.querySelector('.side .review-bar button[aria-label="Changes shown"]')?.textContent;
      const names = [...document.querySelectorAll(".side-body .changed-file .changed-file-name")].map((n) => n.textContent);
      return bar?.includes("This turn") && names.length === 3 ? { bar, names } : null;
    }),
  );
  check(!!opened && same(opened.names, ["a.ts", "gone.ts", "new.ts"]), "its head opens just this turn", opened);
  // Opened from the chat, Changes is where the user is (docs/design.md, The side column): ⌘W closes it, ⌘F finds in it.
  const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", name, false), name);
  await command("close-tab");
  check((await until(async () => !(await changesShown()), 3000)) && !(await page.locator(".alert").count()), "⌘W then closes Changes, not the chat");
  await block(0).locator(".turn-edits-head").click();
  await until(changesShown);
  await command("find");
  check(await until(() => page.evaluate(() => !!document.activeElement?.matches('[data-pane="side"] .find-input')), 3000), "opened again, ⌘F finds in it");
  await page.keyboard.press("Escape");
  check((await rows(0)).length === 3, "and its files stay listed under it", await rows(0));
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

  // ---- a newer turn ended: This turn is its changes; an earlier one's, opened from its card
  await ask(bash("perl -pi -e 's/^three$/THREE/' src/a.ts && printf 'export const c = 1;\\n' > src/c.ts"));
  check(await shows("This turn", ["a.ts", "c.ts"]), "a newer turn ended: This turn is that one's changes");
  await block(0).locator(".turn-edits-head").click();
  check(await shows("This turn", ["a.ts", "gone.ts", "new.ts"]), "and an earlier one's, opened from its card");

  // ---- a file with a space in its name (git ends such a path with a tab): picked, it's gone to as any is
  await ask(bash("printf 'export const notes = 1;\\n' > 'src/my notes.ts'"));
  fs.writeFileSync(SLOW, "");
  await blocks().last().locator('.turn-edits-file[data-path="src/my notes.ts"]').click();
  // Git slow to answer: that it's reading, never "0 files", nor what was shown before for it.
  const waiting = await until(() =>
    page.evaluate(() => {
      const side = document.querySelector(".side-body .review");
      return !!side?.querySelector(".page-loading") && side.querySelector('button[aria-label="Files"] .pill-label')?.textContent === "Files" && !side.querySelector(".changed-file");
    }),
  1500);
  check(waiting, "its diff slow to read: Changes says it's reading, no files counted, none of another turn's shown", await page.locator(".side-body .review").innerText());
  await until(() => page.locator(".side-body .page-loading").evaluate((el) => getComputedStyle(el).opacity === "1"));
  const fades = fadesOver(page, ".side-body .changed-file");
  fs.rmSync(SLOW);
  check(await fades, "read, that fades out over them");
  const spaced = await until(() =>
    page.evaluate(() => {
      const changes = document.querySelector(".side-body .changes");
      const file = changes?.querySelector('[data-path="src/my notes.ts"]');
      return !!file?.querySelector(".diff") && file.querySelector(".changed-file-name")?.textContent === "my notes.ts" && Math.abs(file.getBoundingClientRect().top - changes.getBoundingClientRect().top) <= 1;
    }),
  );
  check(spaced, "a file with a space in its name: gone to, named right");

  // ---- a branch 30 files ahead merged as a turn goes, between two edits of its own (the first committed), and a folder it
  // ignores, built before: only the turn's own edits are listed
  fs.mkdirSync(path.join(REPO, "out"));
  write("out/built.js", "1\n");
  await ask(bash("printf 'export const e = 1;\\n' > src/e.ts && git add src && git commit -qm mine && git merge -q --no-edit ahead && perl -pi -e 's/^one$/ONE/' src/a.ts && echo out/ > .gitignore && echo 2 > out/built.js"));
  check(file("src/theirs0.ts") !== null && same(lastReply().edits?.files.map((f) => f.path), [".gitignore", "src/a.ts", "src/e.ts"]) && lastReply().edits.added === 3, "a branch merged and a folder ignored as a turn goes: its edits are its own alone", lastReply().edits);

  // ---- turns reports set going (no one's words): the edits of all of them, since the message sent, one block under the last;
  // the turn before keeps none. A change between them that's no turn's: a block each.
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Resumed"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Resumed");
  await page.locator(".thread-composer [role=textbox]").waitFor();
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
  await until(async () => (await blocks().count()) === 1 && (await block(0).locator(".turn-edits-title").textContent()) === "Modified 2 files", 5000);
  const one = await shown().evaluate((list, id) => [...list.querySelectorAll(".turn-edits")].map((b) => ({ title: b.querySelector(".turn-edits-title")?.textContent, last: b.parentElement?.lastElementChild === b && b.closest(".reply") === [...list.querySelectorAll(".reply")].at(-1), reply: b.closest(".reply")?.dataset.message === id })), head.id);
  check(same(one, [{ title: "Modified 2 files", last: true, reply: true }]), "one block, the reply's last part (the turns joined under the message's reply)", one);
  const had = saved(RESUMED).messages.length;
  const between = toResumed([bash("perl -pi -e 's/^four$/FOUR/' src/a.ts"), later([bash("perl -pi -e 's/^five$/FIVE/' src/a.ts")], 3)].join("\n"), 2);
  await until(async () => saved(RESUMED).messages.length === had + 2 && saved(RESUMED).messages.at(-1).role === "assistant" && !(await replying(RESUMED)), 15000);
  fs.writeFileSync(path.join(RESUMED_TREE, "src", "b.ts"), "export const b = 2;\n");
  await between;
  const [apart, after] = resumed().slice(-2);
  check(apart.edits?.count === 1 && after.edits?.count === 1 && after.edits.files[0]?.path === "src/a.ts" && after.edits.added === 1,
    "a file changed between (no turn's): neither carried on, a block each, the change between in neither", [apart.edits, after.edits]);

  // ---- a report between two turns that each changed files, saved so: each turn's block right under its own reply, the
  // second's under the report's reply
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Reports"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Reports");
  await until(async () => (await blocks().count()) === 2, 5000);
  const more = block(1).locator(".turn-edits-more");
  // Andrew's call, Dec 22: "when it says {n} more files, it should just open the Changes tab instad of expandign everything".
  const beside = () => page.evaluate(() => !!document.querySelector('.side .review-bar button[aria-label="Changes shown"]')?.checkVisibility());
  check((await rows(1)).length === 4 && (await more.textContent()) === "2 more files" && !(await beside()), "only four rows, then how many more there are", { rows: await rows(1), more: await more.textContent(), beside: await beside() });
  await more.click();
  check(!!(await until(beside, 8000)) && (await rows(1)).length === 4 && (await more.textContent()) === "2 more files", "clicked, Changes opens beside the chat on the whole turn, the block keeping its four");
  const placed = await shown().evaluate((list, ids) => [...list.querySelectorAll(".turn-edits")].map((block) => {
    const reply = block.closest(".reply");
    return { reply: reply?.dataset.message === ids.first ? "first" : reply?.dataset.message === ids.report ? "report" : reply?.dataset.message ?? null, last: reply?.lastElementChild === block, title: block.querySelector(".turn-edits-title")?.textContent ?? null };
  }), PIECES);
  check(
    same(placed, [
      { reply: "first", last: true, title: "Modified 1 file" },
      { reply: "report", last: true, title: "Modified 6 files" },
    ]),
    "a background report between two turns that changed files: each turn's edits under its own reply, none lost under the first",
    placed,
  );

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();

  // ---- HEAD's log keeps whole seconds: in a checkpoint's own, a checkout just before it isn't the turn's, one just after it is
  // (gitMoves alone, in a worktree of its own, its times set)
  const { countedFrom } = require("../dist/main/gitMoves");
  const MOVES = path.join(WORK, "moves");
  execFileSync("git", ["worktree", "add", "-q", "-b", "moves", MOVES], { cwd: MAIN, env });
  const second = Math.floor(Date.now() / 1000) + 60;
  const inMoves = (at, ...args) => execFileSync("git", args, { cwd: MOVES, env: { ...env, GIT_COMMITTER_DATE: `@${at} +0000` }, encoding: "utf8" }).trim();
  const ahead = inMoves(second, "rev-parse", "ahead");
  const checkpointAt = (at) => inMoves(at, "commit-tree", `${ahead}^{tree}`, "-p", ahead, "-m", "Void checkpoint");
  inMoves(second, "checkout", "-q", "ahead");
  const afterIt = checkpointAt(second);
  check((await countedFrom(MOVES, afterIt, afterIt)) === afterIt, "a checkout just before the checkpoint, in its second: not the turn's");
  const beforeIt = checkpointAt(second + 1);
  inMoves(second + 1, "checkout", "-q", "moves");
  check((await countedFrom(MOVES, beforeIt, beforeIt)) === inMoves(second + 1, "rev-parse", "moves"), "one just after it, in its second: the turn's, counted from where it took HEAD");
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
