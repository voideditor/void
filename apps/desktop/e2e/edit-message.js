// Editing a message (docs/design.md, Editing a message), in Chat view and Spec view alike: a message the user typed has a
// pencil under it, shown as it's pointed at; clicked, the message is its edit box in place, as wide as it was (Cancel and Send
// inside at the bottom right, Escape cancels). Sent, the chat goes back to before it and it's sent again as edited, its reply asked for. As each reply
// starts, the worktree's files are kept on its message (a commit on a private ref, the branch and what's staged untouched);
// if they've changed since the message edited was sent, sending asks first: click outside (back to the edit box), Chat only, or
// Chat and files (put back as they were). Undo edit, under the message sent as edited, brings back the chat as it was, and
// the files if the edit put them back. A message just sent is edited as any is, its reply going stopped first. A chat
// deleted takes its checkpoints' refs with it. Driven through the built app, hidden, --mock-ai, in a real git worktree.
// Usage: node e2e/edit-message.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "chat" }));
fs.writeFileSync(
  MODELS,
  JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", npm: "@ai-sdk/anthropic", env: ["ANTHROPIC_API_KEY"], models: { "claude-opus-5-5": { id: "claude-opus-5-5", name: "Claude Opus 5.5", tool_call: true, release_date: "2026-01-01", limit: { context: 1000000, output: 8000 } } } } }),
);
// A task's chat in the worktree, its first exchange from before (no checkpoint: there's nothing to put back for it).
const at = Date.now() - 600_000;
const CHAT = randomUUID();
const SPEC = randomUUID();
const said = (text) => ({ type: "text", text, state: "done" });
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT, mode: "chat", projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Edits", model: "claude-opus-5-5", createdAt: at, updatedAt: at, readAt: at,
    messages: [
      { id: randomUUID(), role: "user", text: "Hello (quiet)", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "Noted.", parts: [{ type: "step-start" }, said("Noted.")], createdAt: at + 1 },
    ],
  }),
);
// The repository’s main worktree has its own Spec task. The Edits worktree stays in Chat.
fs.writeFileSync(
  path.join(DATA, "threads", `${SPEC}.json`),
  JSON.stringify({
    id: SPEC, mode: "spec", projectId: "p-demo", worktreePath: MAIN, worktreeLabel: "main", title: "Spec edits", model: "claude-opus-5-5", createdAt: at + 2, updatedAt: at + 5, readAt: at + 5,
    messages: [
      { id: randomUUID(), role: "user", text: "[text 1] Hello (quiet)", createdAt: at + 2 },
      { id: randomUUID(), role: "assistant", text: "Noted.", parts: [said("Noted.")], createdAt: at + 3, finished: true },
      { id: randomUUID(), role: "user", text: "[text 2] Later (quiet)", createdAt: at + 4 },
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
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: MODELS } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar .row");
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Edits"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Edits");
  await page.locator(".thread-composer textarea").waitFor();

  const replying = (thread = CHAT) => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), thread);
  const settled = (count, id = CHAT) => until(async () => saved(id).messages.length === count && saved(id).messages.at(-1).role === "assistant" && !(await replying(id)), 30000);
  /**
   * Till the message an edit sent (`words`) is replied to ("Noted."), saved, none going: waited for by what it ends as, not a
   * count, which the chat can have before the edit's in (Chat only), or between the reply it stopped and its rewind (that
   * reply's stopped call kept, it's saved: none going, the last a reply's).
   */
  const repliedTo = (words) => until(async () => same(texts().slice(-2), [words, "> Noted."]) && !(await replying()), 30000);
  /** Sends `text`, waiting for its reply, saved. */
  const ask = async (text) => {
    const count = saved().messages.length + 2;
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await settled(count);
  };
  const shown = () => page.locator(".messages:not([hidden])");
  const bubble = (words) => shown().locator(".user-message", { has: page.locator(".message-text", { hasText: words }) });
  const away = () => page.mouse.move(5, 450);
  /** The pencil of the message with `words`, pointed at, then clicked: its edit box, its words all picked. */
  const edit = async (words) => {
    await bubble(words).locator(".message").hover();
    await bubble(words).locator(".message-edit").click();
    await shown().locator(".message.editing textarea").waitFor({ timeout: 3000 });
    await page.keyboard.press("Meta+A");
  };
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

  // ---- its pencil: under it, 4 down, at its very right, 24 square, Copy 4 before it, their middles on one line; shown only
  // as it's pointed at
  await away();
  const unpointed = await bubble("Second").locator(".message-edit").evaluate((el) => getComputedStyle(el).opacity);
  await bubble("Second").locator(".message").hover();
  const pointed = await until(() => bubble("Second").locator(".message-edit").evaluate((el) => getComputedStyle(el).opacity === "1"), 2000);
  const placed = await bubble("Second").evaluate((el) => {
    const [pencil, copy, message] = [".message-edit", ".message-copy", ".message"].map((s) => el.querySelector(s).getBoundingClientRect());
    return { under: Math.round(pencil.top - message.bottom), right: Math.round(pencil.right - message.right), copy: Math.round(pencil.left - copy.right), middles: Math.round(copy.top + copy.height / 2 - (pencil.top + pencil.height / 2)), size: [pencil.width, pencil.height] };
  });
  const pencils = await shown().locator(".message-edit").count();
  check(unpointed === "0" && pointed && same(placed, { under: 4, right: 0, copy: 4, middles: 0, size: [24, 24] }) && pencils === 3, "a pencil under each message, 4 down, at its very right, Copy 4 before it, their middles on one line, shown only as it's pointed at", { unpointed, pointed, placed, pencils });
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
  // Editing uses the space previously reserved for the hover buttons.
  const rowHeight = (where) => where.locator(".message-row").evaluate((el) => el.getBoundingClientRect().height);
  const height = await rowHeight(bubble("Second"));
  const wide = await bubble("Second").locator(".message-row > .message").evaluate((el) => Math.round(el.getBoundingClientRect().width));

  // ---- clicked: allow a short bubble to widen just enough for Cancel and Send inside it.
  await bubble("Second").locator(".message-edit").click();
  const editingHeight = await rowHeight(shown().locator(".user-message", { has: page.locator(".message.editing") }));
  check(editingHeight === height, "editing keeps the message row the same height", { height, editingHeight });
  const box = await page.evaluate((wide) => {
    const field = document.querySelector(".messages:not([hidden]) .message.editing textarea");
    const el = field.closest(".message");
    const [cancel, send] = [...el.querySelectorAll(".message-edit-buttons button")].map((button) => button.getBoundingClientRect());
    const controls = send.right - cancel.left + 28;
    return {
      text: field?.value,
      focused: document.activeElement === field,
      end: field?.selectionStart === field?.value.length,
      width: Math.abs(el.getBoundingClientRect().width - Math.max(wide, controls)) <= 1,
      buttons: [...document.querySelectorAll(".messages:not([hidden]) .message-edit-buttons button")].map((b) => b.textContent),
      messages: document.querySelectorAll(".messages:not([hidden]) .messages-inner > .user-message").length,
    };
  }, wide);
  check(same(box, { text: "Second (quiet)", focused: true, end: true, width: true, buttons: ["Cancel", "Send"], messages: 3 }), "clicked, the message is its edit box in place: wide enough for its words and controls, focused at its end, Cancel and Send with it, the rest as it was", { ...box, wide });
  const actions = await shown().locator(".message.editing").evaluate((el) => {
    const edited = el.getBoundingClientRect();
    const field = el.querySelector("textarea").getBoundingClientRect();
    const [cancel, send] = [...el.querySelectorAll(".message-edit-buttons button")].map((b) => b.getBoundingClientRect());
    return send && cancel && {
      right: Math.round(edited.right - send.right),
      bottom: Math.round(edited.bottom - send.bottom),
      under: Math.round(send.top - field.bottom),
      gap: Math.round(send.left - cancel.right),
      sizes: [cancel.height, send.height],
    };
  });
  check(same(actions, { right: 14, bottom: 10, under: 4, gap: 4, sizes: [24, 24] }), "Cancel and Send sit at the bottom right inside the bubble, 4px below the field", actions);
  await page.keyboard.type(" More");
  await page.keyboard.press("Escape");
  const cancelled = { editing: await shown().locator(".message.editing").count(), text: await bubble("Second").locator(".message-text").innerText(), saved: texts().length };
  check(same(cancelled, { editing: 0, text: "Second (quiet)", saved: 6 }), "Escape cancels: the message as it was", cancelled);

  // ---- sent, its files changed since: it asks first. Clicking outside goes back to the edit box.
  await edit("First");
  await page.keyboard.type("First, edited (quiet)");
  await page.keyboard.press("Enter");
  const asked = await until(alert, 5000);
  check(
    same(asked, { title: "Rewind the files too?", words: "Should we rewind just the chat, or also the files? You can always undo this.", buttons: ["Chat only", "Chat and files"] }),
    "sent, with the files changed since it was: asked first, Chat only or Chat and files",
    asked,
  );
  await page.locator(".alert-overlay").click({ position: { x: 40, y: 100 } });
  const back = {
    alert: await until(async () => !(await alert()), 2000),
    text: await shown().locator(".message.editing textarea").inputValue().catch(() => null),
    focused: await until(() => page.evaluate(() => document.activeElement?.matches(".message.editing textarea") ?? false), 2000),
    saved: texts().length,
  };
  check(same(back, { alert: true, text: "First, edited (quiet)", focused: true, saved: 6 }), "Click outside: back to the edit box, as typed, focused, the chat as it was", back);

  // ---- Chat and files: the chat back to before it, it sent again as edited and replied to; the files as they were then
  const before = texts();
  await page.keyboard.press("Enter");
  await until(alert, 5000);
  await page.locator(".alert-buttons button", { hasText: "Chat and files" }).click();
  await settled(4);
  const edited = saved().messages.at(-2);
  check(
    same(texts(), ["Hello (quiet)", "> Noted.", "First, edited (quiet)", "> Noted."]) && edited.edit?.previous.length === 4 && /^[0-9a-f]{40}$/.test(edited.edit?.files ?? "") && edited.checkpoint === first.checkpoint,
    "Chat and files: the chat back to before it, it sent again as plain text, and replied to",
    { texts: texts(), edit: edited.edit && { previous: edited.edit.previous.length, files: edited.edit.files } },
  );
  check(same(files(), { readme: "# Demo\n", a: null, b: null }) && git("rev-parse", "HEAD") === head && git("status", "--porcelain") === "", "and the files as they were when it was sent: changed ones back, new ones gone; the branch untouched", { files: files(), status: git("status", "--porcelain") });
  const undo = await until(() => bubble("First, edited").locator(".undo-edit").evaluate((el) => {
    const link = el.getBoundingClientRect();
    const [message, row] = [".message", ".message-row"].map((s) => el.closest(".user-message").querySelector(s).getBoundingClientRect());
    return { text: el.textContent, right: Math.round(message.right - link.right), under: Math.round(link.top - row.bottom), link: el.matches(".link") };
  }).catch(() => null), 5000);
  const shownNow = await shown().locator(".messages-inner > .user-message .message-text").allInnerTexts();
  check(same(undo, { text: "Undo edit", right: 0, under: 4, link: true }) && same(shownNow, ["Hello (quiet)", "First, edited (quiet)"]), "shown so, Undo edit under it, at its right, 4 under its row (its pencil's and Copy's)", { undo, shownNow });

  // ---- Undo edit: the chat as it was, and the files as they were before the edit
  await bubble("First, edited").locator(".undo-edit").click();
  await until(() => same(texts(), before), 5000);
  check(same(texts(), before), "Undo edit: the chat as it was before the edit", texts());
  check(same(files(), { readme: "# Demo, changed\n", a: "after first\n", b: "after second\n" }), "and the files as they were before it", files());
  const afterUndo = await until(async () => (await shown().locator(".messages-inner > .user-message .message-text").allInnerTexts()).length === 3 && (await shown().locator(".undo-edit").count()) === 0, 5000);
  check(afterUndo, "shown so, no Undo edit (its last message wasn't an edit)");

  // ---- the files as they were when it was sent: sent at once, nothing asked
  fs.rmSync(path.join(REPO, "b.txt"));
  await edit("Second");
  await page.keyboard.type("Second, edited (quiet)");
  await page.keyboard.press("Enter");
  const popups = () => page.locator(".error-popup").allInnerTexts();
  const atOnce = await until(async () => (await alert()) ?? ((await popups()).length > 0 ? await popups() : null) ?? (texts().at(-2) === "Second, edited (quiet)" && texts().at(-1) === "> Noted." && !(await replying()) ? "sent" : null), 15000);
  check(atOnce === "sent" && !saved().messages.at(-2).edit?.files, "the files as they were when it was sent: sent at once, nothing asked, nothing put back", { atOnce, texts: texts() });

  // ---- Chat only: the chat back to before it, the files as they are; Undo edit brings back the chat alone
  fs.writeFileSync(path.join(REPO, "b.txt"), "after the edit\n");
  await edit("Second, edited");
  await page.keyboard.type("Second, again (quiet)");
  await page.keyboard.press("Enter");
  await until(alert, 5000);
  await page.locator(".alert-buttons button", { hasText: "Chat only" }).click();
  await repliedTo("Second, again (quiet)");
  check(same(texts().slice(-2), ["Second, again (quiet)", "> Noted."]) && same(files(), { readme: "# Demo, changed\n", a: "after first\n", b: "after the edit\n" }), "Chat only: the chat back to before it, the files as they are", { texts: texts(), files: files() });
  await bubble("Second, again").locator(".undo-edit").click();
  await until(() => texts().at(-2) === "Second, edited (quiet)", 5000);
  const undone = await until(async () => (await shown().locator(".undo-edit").count()) === 1 && (await bubble("Second, edited").locator(".undo-edit").count()) === 1, 5000);
  check(texts().at(-2) === "Second, edited (quiet)" && file("b.txt") === "after the edit\n" && undone, "its Undo edit: the chat alone back, and the edit before it has its own Undo edit", { texts: texts(), b: file("b.txt") });

  // ---- a message just sent, its reply going: edited as any is, the reply stopped first
  // Its reply kept going a while by a command (a stream of its own as long would keep a page under load busy, not the reply).
  await page.fill(".thread-composer textarea", '/tool bash {"command":"sleep 3"}');
  await page.press(".thread-composer textarea", "Enter");
  const going = await until(async () => (await replying()) && (await bubble("sleep 3").locator(".message-edit").count()) === 1, 10000);
  await edit("sleep 3");
  await page.keyboard.type("Shorter (quiet)");
  await page.keyboard.press("Enter");
  await repliedTo("Shorter (quiet)");
  const last = saved().messages.at(-2);
  check(
    going && !(await alert()) && same(texts().slice(-2), ["Shorter (quiet)", "> Noted."]) && last.edit?.previous[0].text.startsWith("/tool bash") && last.edit.previous.length <= 2,
    "a message just sent, edited while its reply goes: the reply stopped (kept with what Undo edit brings back), it sent again as edited",
    { going, texts: texts(), previous: last.edit?.previous.map((m) => m.text.slice(0, 30)) },
  );

  // ---- Spec view has the same controls as Chat, and a status to the left of the message.
  await page.locator(".page-title .crumb", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Spec edits"]').click();
  const item = (words) => shown().locator(".spec-item", { has: page.locator(".spec-message", { hasText: words }) });
  await item("Hello").locator(".spec-message .message").hover();
  // Measured once its state's still: a turning one's box is wider as it turns.
  const specPlaced = await until(() => item("Hello").evaluate((el) => {
    const pencil = el.querySelector(".message-edit");
    const still = el.querySelector(".spec-mark:not(.spin)");
    const [box, copy, mark, bubble] = [pencil.getBoundingClientRect(), el.querySelector(".message-copy").getBoundingClientRect(), still?.getBoundingClientRect(), el.querySelector(".spec-message > .message").getBoundingClientRect()];
    return getComputedStyle(pencil).opacity === "1" && !!mark && {
      under: Math.round(box.top - bubble.bottom),
      right: Math.round(box.right - bubble.right),
      copy: Math.round(box.left - copy.right),
      state: Math.round(bubble.left - mark.right),
      middles: Math.round(bubble.top + bubble.height / 2 - (mark.top + mark.height / 2)),
    };
  }), 15000);
  check(same(specPlaced, { under: 4, right: 0, copy: 4, state: 8, middles: 0 }), "Hovering a Spec message shows Copy and Edit below its right edge, with the status centered to its left", specPlaced);
  const specHeight = await rowHeight(item("Hello"));
  await item("Hello").locator(".message-edit").click();
  await shown().locator(".spec-message .message.editing textarea").waitFor({ timeout: 3000 });
  const specEditingHeight = await rowHeight(shown().locator(".spec-item", { has: page.locator(".message.editing") }));
  check(specEditingHeight === specHeight, "in Spec view, editing keeps the message row the same height", { specHeight, specEditingHeight });
  const specBox = await item("Hello").evaluate((el) => ({ mark: !!el.querySelector(".spec-message > .spec-mark"), text: el.querySelector("textarea")?.value }));
  await page.keyboard.press("Meta+A");
  await page.keyboard.type("Hello again (quiet)");
  await page.keyboard.press("Enter");
  await settled(2, SPEC);
  const items = await until(async () => {
    const got = await shown().locator(".spec-item .spec-message .message-text").allInnerTexts();
    return got.length === 1 ? got : null;
  }, 5000);
  check(
    specBox.mark && specBox.text === "Hello (quiet)" && same(texts(SPEC), ["[text 1] Hello again (quiet)", "> Noted."]) && same(items, ["Hello again (quiet)"]),
    "its edit box in place, its state still at its left; sent (from before its files were kept: nothing asked), the spec back to before it, it sent again as edited",
    { specBox, texts: texts(SPEC), items },
  );

  // ---- its task deleted (its worktree first, then its chats): its checkpoints' refs gone too, found from the project's folder
  const kept = git("for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${CHAT}`).split("\n").filter(Boolean);
  const gone = await page.evaluate(({ project, worktree }) => window.api.deleteWorktree(project, worktree).then((r) => r.deleted), { project: "p-demo", worktree: REPO });
  const refsLeft = () => execFileSync("git", ["for-each-ref", "--format=%(refname)", `refs/void/checkpoints/${CHAT}`], { cwd: MAIN, env, encoding: "utf8" }).trim();
  const cleaned = await until(() => !fs.existsSync(path.join(DATA, "threads", `${CHAT}.json`)) && refsLeft() === "", 10000);
  check(kept.length > 0 && gone && cleaned, "its task deleted: its chat's checkpoints' refs deleted from the repository with it", { kept: kept.length, gone, left: refsLeft() });

  check(logs.length === 0, "no page errors", logs);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
