// Resetting to a message (docs/design.md, Resetting to a message; the user's calls, Dec 23, in place of editing one): a message
// the user typed has Reset where Edit was, under it, shown as it's pointed at. Pressed, nothing asked, the chat goes back to before
// it, it and all after it taken out, its words back in the input box above what's typed; the worktree's files stay as they are
// (a reset never rewinds them). Undo reset, at the chat's end, brings the chat back and takes its words out of the box. As each
// reply starts, the worktree's files are kept on its message (a commit on a private ref, the branch and what's staged
// untouched). A message just sent is reset as any is, its reply going stopped first. A chat deleted takes its checkpoints' refs
// with it. Driven through the built app, hidden, --mock-ai, in a real git worktree.
// Usage: node e2e/edit-message.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { typedIn } = require("./lib/box");
const { RETINA } = require("./lib/retina");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "edit-message");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "main");
const REPO = path.join(WORK, "demo");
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
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
const git = (...args) => execFileSync("git", args, { cwd: REPO, env, encoding: "utf8" }).trim();
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
fs.writeFileSync(
  MODELS,
  JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", npm: "@ai-sdk/anthropic", env: ["ANTHROPIC_API_KEY"], models: { "claude-opus-5-5": { id: "claude-opus-5-5", name: "Claude Opus 5.5", tool_call: true, release_date: "2026-01-01", limit: { context: 1000000, output: 8000 } } } } }),
);
// A task's chat in the worktree, its first exchange from before (no checkpoint: there's nothing to put back for it).
const at = Date.now() - 600_000;
const CHAT = randomUUID();
const OLD = randomUUID();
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
// A separate chat on main, from before checkpoints were kept.
fs.writeFileSync(
  path.join(DATA, "threads", `${OLD}.json`),
  JSON.stringify({
    id: OLD, projectId: "p-demo", worktreePath: MAIN, worktreeLabel: "main", title: "Old edits", model: "claude-opus-5-5", createdAt: at + 2, updatedAt: at + 5, readAt: at + 5,
    messages: [
      { id: randomUUID(), role: "user", text: "Hello (quiet)", createdAt: at + 2 },
      { id: randomUUID(), role: "assistant", text: "Noted.", parts: [said("Noted.")], createdAt: at + 3, finished: true },
      { id: randomUUID(), role: "user", text: "Later (quiet)", createdAt: at + 4 },
      { id: randomUUID(), role: "assistant", text: "Noted.", parts: [said("Noted.")], createdAt: at + 5, finished: true },
    ],
  }),
);
const saved = (id = CHAT) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const texts = (id = CHAT) => saved(id).messages.map((m) => (m.role === "user" ? m.text : `> ${m.text || (m.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("")}`.slice(0, 40)));
const userOf = (words) => saved().messages.find((m) => m.role === "user" && m.text.endsWith(words));
const file = (name) => (fs.existsSync(path.join(REPO, name)) ? fs.readFileSync(path.join(REPO, name), "utf8") : null);
const files = () => ({ readme: file("README.md"), a: file("a.txt"), b: file("b.txt") });

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", RETINA], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: MODELS } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Edits"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Edits");
  await page.locator(".thread-composer [role=textbox]").waitFor();

  const replying = (thread = CHAT) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), thread);
  const settled = (count, id = CHAT) => until(async () => saved(id).messages.length === count && saved(id).messages.at(-1).role === "assistant" && !(await replying(id)), 30000);
  /**
   * Till the message an edit sent (`words`) is replied to ("Noted."), saved, none going: waited for by what it ends as, not a
   * count, which the chat can have before the edit's in, or between the reply it stopped and its rewind (that reply's stopped
   * call kept, it's saved: none going, the last a reply's).
   */
  const repliedTo = (words) => until(async () => same(texts().slice(-2), [words, "> Noted."]) && !(await replying()), 30000);
  /** Sends `text`, waiting for its reply, saved. */
  const ask = async (text) => {
    const count = saved().messages.length + 2;
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    await settled(count);
  };
  const shown = () => page.locator(".messages:not([hidden])");
  const bubble = (words) => shown().locator(".user-message", { has: page.locator(".message-text", { hasText: words }) });
  const away = () => page.mouse.move(5, 450);
  /** The Reset of the message with `words`. */
  const resetOf = (words) => bubble(words).locator(".message-reset");
  /** The message with `words` pointed at, then its Reset pressed. */
  const reset = async (words) => {
    await bubble(words).locator(".message").hover();
    await resetOf(words).click();
  };
  const box = () => typedIn(page.locator(".thread-composer [role=textbox]"));
  const alert = () => page.evaluate(() => {
    const el = document.querySelector(".alert");
    return el && { title: el.querySelector(".alert-title")?.textContent, words: el.querySelector(".alert-description")?.textContent, buttons: [...el.querySelectorAll(".alert-buttons button")].map((b) => b.textContent) };
  });
  const head = git("rev-parse", "HEAD");

  // ---- each reply's start keeps the worktree's files on its message: a commit on a private ref, the branch and what's staged untouched
  await ask("First (quiet)");
  fs.writeFileSync(path.join(REPO, "a.txt"), "after first\n");
  fs.writeFileSync(path.join(REPO, "README.md"), "# Demo, changed\n");
  await ask("Second (quiet)");
  fs.writeFileSync(path.join(REPO, "b.txt"), "after second\n");
  const [first, second] = [userOf("First (quiet)"), userOf("Second (quiet)")];
  const refs = git("for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${CHAT}`).split("\n").filter(Boolean);
  check(
    /^[0-9a-f]{40}$/.test(first?.checkpoint ?? "") && /^[0-9a-f]{40}$/.test(second?.checkpoint ?? "") && first.checkpoint !== second.checkpoint && refs.length === 2 && refs.includes(`refs/void/checkpoints/${CHAT}/${second.checkpoint}`),
    "as each reply starts, the worktree's files are kept on its message: a commit each, on a private ref",
    { first, second, refs },
  );
  check(
    git("show", `${second.checkpoint}:a.txt`) === "after first" && git("show", `${second.checkpoint}:README.md`) === "# Demo, changed" && git("rev-parse", `${second.checkpoint}^`) === head,
    "its commit has the files as they were (untracked ones too), on the branch's last commit",
  );
  check(git("rev-parse", "HEAD") === head && git("status", "--porcelain") === "M README.md\n?? a.txt\n?? b.txt", "the branch and what's staged as they were", git("status", "--porcelain"));

  // ---- its Reset, where Edit was: under it, 4 down, at its very right, 24 square, Copy 4 before it, their middles on one line;
  // shown only as it's pointed at; no pencil
  await away();
  const unpointed = await resetOf("Second").evaluate((el) => getComputedStyle(el).opacity);
  await bubble("Second").locator(".message").hover();
  const pointed = await until(() => resetOf("Second").evaluate((el) => getComputedStyle(el).opacity === "1"), 2000);
  const placed = await bubble("Second").evaluate((el) => {
    const [button, copy, message] = [".message-reset", ".message-copy", ".message"].map((s) => el.querySelector(s).getBoundingClientRect());
    return { under: Math.round(button.top - message.bottom), right: Math.round(button.right - message.right), copy: Math.round(button.left - copy.right), middles: Math.round(copy.top + copy.height / 2 - (button.top + button.height / 2)), size: [button.width, button.height] };
  });
  const resets = await shown().locator(".message-reset").count();
  const pencils = await shown().locator('.message-edit[aria-label="Edit"]').count();
  check(unpointed === "0" && pointed && same(placed, { under: 4, right: 0, copy: 4, middles: 0, size: [24, 24] }) && resets === 3 && pencils === 0, "Reset under each message where Edit was, 4 down, at its very right, Copy 4 before it, their middles on one line, shown only as it's pointed at; no pencil", { unpointed, pointed, placed, resets, pencils });
  // As wide as its words, however few (the user's call, Dec 19: "it should always fit to the message if its small"): its
  // words' own width and its padding, nothing more.
  const fits = await shown().locator(".messages-inner > .user-message .message-row > .message").evaluateAll((els) =>
    els.map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el.querySelector(".message-text"));
      const s = getComputedStyle(el);
      return Math.round(el.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - range.getBoundingClientRect().width);
    }),
  );
  check(fits.length === 3 && fits.every((spare) => spare >= 0 && spare <= 1), "each message as wide as its words, however few", fits);

  // ---- reset, the files changed since it was sent: nothing asked; it and all after it out, its words back in the box above
  // what's typed; the files as they are, never rewound; Undo reset at the chat's end, at its right
  const before = texts();
  const kept = { readme: "# Demo, changed\n", a: "after first\n", b: "after second\n" };
  await page.fill(".thread-composer [role=textbox]", "Typed already");
  await reset("First");
  await until(() => same(texts(), ["Hello (quiet)", "> Noted."]), 5000);
  check(!(await alert()) && same(texts(), ["Hello (quiet)", "> Noted."]) && (await until(async () => (await box()) === "First (quiet)\nTyped already", 3000)), "reset: nothing asked; it and all after it taken out, its words back in the box above what's typed", { texts: texts(), box: await box() });
  check(same(files(), kept) && git("rev-parse", "HEAD") === head, "and the files as they are, never rewound, the branch untouched", files());
  const undo = shown().locator(".reset-undo button");
  const undoAt = await undo.evaluate((el) => ({ text: el.textContent, link: el.matches(".link"), right: Math.round(el.closest(".messages-inner").getBoundingClientRect().right - el.getBoundingClientRect().right) }));
  check(same(undoAt, { text: "Undo reset", link: true, right: 0 }), "Undo reset at the chat's end, at its right", undoAt);

  // ---- Undo reset: the chat as it was, its words out of the box, what was typed left, the files as they are
  await undo.click();
  await until(() => same(texts(), before), 5000);
  check(same(texts(), before) && (await until(async () => (await box()) === "Typed already", 3000)), "Undo reset: the chat as it was, its words out of the box, what was typed left", { texts: texts(), box: await box() });
  check(same(files(), kept), "and the files as they are", files());
  // And the chat at its very bottom with it (the user's call, Dec 24: "when u clcik undo reset it should scroll u down to very
  // boottom").
  const bottom = await shown().evaluate((s) => Math.round(s.scrollHeight - s.scrollTop - s.clientHeight));
  check(bottom <= 1, "Undo reset: the chat at its very bottom", bottom);
  check(await until(async () => (await shown().locator(".reset-undo").count()) === 0, 3000), "no Undo reset once it's undone");

  // ---- reset again, then sent from the box: a new turn, its Undo reset gone
  await page.fill(".thread-composer [role=textbox]", "");
  await reset("Second");
  await until(async () => (await box()) === "Second (quiet)", 5000);
  await page.fill(".thread-composer [role=textbox]", "Second, again (quiet)");
  await page.press(".thread-composer [role=textbox]", "Enter");
  await repliedTo("Second, again (quiet)");
  check(same(texts(), ["Hello (quiet)", "> Noted.", "First (quiet)", "> Noted.", "Second, again (quiet)", "> Noted."]) && (await shown().locator(".reset-undo").count()) === 0, "reset, then sent again: a new turn, no Undo reset", texts());

  // ---- a message just sent, its reply going: reset as any is, the reply stopped first
  // Its reply kept going a while by a command (a stream of its own as long would keep a page under load busy, not the reply).
  const command = '/tool bash {"command":"sleep 3"}';
  await page.fill(".thread-composer [role=textbox]", command);
  await page.press(".thread-composer [role=textbox]", "Enter");
  const going = await until(async () => (await replying()) && (await shown().locator(".tool-group-head", { hasText: "Running sleep" }).count()) === 1, 10000);
  await reset("sleep 3");
  const stopped = await until(async () => !(await replying()) && texts().at(-2) === "Second, again (quiet)", 10000);
  check(going && stopped && !(await alert()) && (await box()) === command, "a message just sent, reset while its reply goes: the reply stopped, it and its reply taken out, its words back in the box", { going, texts: texts(), box: await box() });
  await page.fill(".thread-composer [role=textbox]", "");

  // ---- Stop, the turn's one message just sent: as its Reset, but no Undo reset (the user's calls, Dec 23: "if stop button resets
  // it it shouldn't say undo reset"); sent more than 5 s before, Stop stops it ("shouldn't reset it if it's been running for more
  // than 5 seconds"), its turn kept, stopped by the user, Resume there.
  const alone = '/tool bash {"command":"sleep 30"}';
  await page.fill(".thread-composer [role=textbox]", alone);
  await page.press(".thread-composer [role=textbox]", "Enter");
  const runs = await until(async () => (await replying()) && (await shown().locator(".tool-group-head", { hasText: "Running sleep" }).count()) === 1, 10000);
  const count = saved().messages.length;
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  const resetByStop = await until(async () => !(await replying()) && saved().messages.length === count - 1 && (await box()) === alone, 10000);
  check(runs && resetByStop && (await shown().locator(".reset-undo").count()) === 0 && saved().reset === undefined, "Stop, the turn's one message just sent: reset to it, its words back in the box, no Undo reset", { texts: texts(), box: await box() });
  await page.press(".thread-composer [role=textbox]", "Enter");
  const sentAt = Date.now();
  await until(async () => (await replying()) && (await shown().locator(".tool-group-head", { hasText: "Running sleep" }).count()) === 1, 10000);
  await sleep(Math.max(0, 5300 - (Date.now() - sentAt)));
  await page.locator('.thread-composer .send[aria-label="Stop"]').click();
  const stoppedKept = await until(async () => !(await replying()) && saved().messages.at(-1)?.role === "assistant" && texts().at(-2) === alone, 10000);
  const info = await page.evaluate((id) => window.api.getState().then((s) => s.threads.find((t) => t.id === id)), CHAT);
  check(stoppedKept && info?.stopped?.by === "you" && (await page.locator('.thread-composer button[aria-label="Resume"]').count()) === 1 && (await box()) === "",
    "Stop, the turn's one message sent more than 5 s before: stopped, kept, Resume there", { texts: texts(), stopped: info?.stopped });

  // ---- an older chat, from before checkpoints were kept: reset as any is.
  await page.locator(".page-title .crumb", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Old edits"]').click();
  await reset("Later");
  await until(() => same(texts(OLD), ["Hello (quiet)", "> Noted."]), 5000);
  check(!(await alert()) && same(texts(OLD), ["Hello (quiet)", "> Noted."]) && (await until(async () => (await box()) === "Later (quiet)", 3000)), "the older chat reset as any is", { texts: texts(OLD), box: await box() });

  // ---- its task deleted (its worktree first, then its chats): its checkpoints' refs gone too, found from the project's folder
  const refsKept = git("for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${CHAT}`).split("\n").filter(Boolean);
  const gone = await page.evaluate(({ project, worktree }) => window.api.deleteWorktree(project, worktree).then((r) => r.deleted), { project: "p-demo", worktree: REPO });
  const refsLeft = () => execFileSync("git", ["for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${CHAT}`], { cwd: MAIN, env, encoding: "utf8" }).trim();
  const cleaned = await until(() => !fs.existsSync(path.join(DATA, "threads", `${CHAT}.json`)) && refsLeft() === "", 10000);
  check(refsKept.length > 0 && gone && cleaned, "its task deleted: its chat's checkpoints' refs deleted from the repository with it", { kept: refsKept.length, gone, left: refsLeft() });

  check(logs.length === 0, "no page errors", logs);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
