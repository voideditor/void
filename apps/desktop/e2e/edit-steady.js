// Editing a message moves nothing (docs/design.md, Editing a message): its pencil clicked, the message is its edit box in
// place, its files, its name and its words just where they were in it, the box as big as the bubble was and where it was.
// Send and Cancel take the place of Copy and Edit below it. In Spec view the status remains beside the bubble.
// The box grows with the draft up to its usual limit, then wraps, and never shrinks below its original width;
// Escape or Cancel, all as it was. In Chat view and Spec view alike, for a task's first message (its name over two lines), a
// one-line message, one with two files, one of three lines with a file, and a long one over two lines (its words wrapped just
// as they were). Measured against the chat's column, so a scroll (or its scrollbar coming, the column moved over by half
// of it) isn't taken for a move. Usage: node e2e/edit-steady.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { pickSpecView } = require("./lib/specMenu");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "edit-steady");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "shop");
const TREE = path.join(WORK, "worktrees", "shop-shelves");
const HOME = path.join(WORK, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 2000)}`}`);
  if (!ok) failures++;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
fs.writeFileSync(path.join(MAIN, "README.md"), "# Shop\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
fs.mkdirSync(path.dirname(TREE), { recursive: true });
git(MAIN, "worktree", "add", "-q", "-b", "shelves", TREE);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-shop", name: "shop", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "chat" }));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));

// The chat: a task's first message (its name, then two lines), a one-line message, one with two files, one of three lines with
// a file, each answered.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const shot = { type: "file", mediaType: "image/png", filename: "shot.png", url: `data:image/png;base64,${PNG}` };
const notes = { type: "file", mediaType: "text/plain", filename: "notes.txt", url: `data:text/plain;base64,${Buffer.from("the shelves").toString("base64")}` };
const at = Date.now() - 3600_000;
let n = 0;
const user = (text, files = [], extra = {}) => ({ id: randomUUID(), role: "user", text, ...(files.length > 0 && { parts: [...files, { type: "text", text }] }), createdAt: at + ++n * 1000, ...extra });
const reply = (text) => ({ id: randomUUID(), role: "assistant", text, parts: [{ type: "step-start" }, { type: "text", text }], createdAt: at + ++n * 1000 });
const MESSAGES = [
  user("[text 1] By the door\nand by the window", [], { title: "Plan the shelves" }),
  reply("Noted."),
  user("[text 2] One line"),
  reply("Noted."),
  user("[text 3] With files", [shot, notes]),
  reply("Noted."),
  user("[text 4] Line one\nLine two\nLine three", [notes]),
  reply("Noted."),
  // 649 wide: over two lines at 85% of the column (584 for its words).
  user("[text 5] Put the long shelf along the north wall, under the window, with the books on its two top rows."),
  reply("Noted."),
];
const CHAT = randomUUID();
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-shop", worktreePath: TREE, worktreeLabel: "shop-shelves", title: "Plan the shelves", createdAt: at, updatedAt: at + n * 1000, readAt: Date.now(), model: "claude-opus-5-5", mode: "spec", messages: MESSAGES }),
);
// Each message by words of its own: its name's words for the first, whose name shows only in Chat view.
const CASES = [
  { name: "a task's first message (its name, two lines)", words: "By the door", title: true },
  { name: "a one-line message", words: "One line" },
  { name: "a message with two files", words: "With files", files: 2 },
  { name: "a message of three lines with a file", words: "Line one", files: 1 },
  { name: "a long message, wrapped", words: "Put the long shelf" },
];

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1300, 1000));
  page.on("pageerror", (err) => check(false, "no page errors", err.message));
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Plan the shelves"]').click();
  await pickSpecView(page, "View hidden chat");
  await page.locator(".thread .messages:not([hidden]) .messages-inner > .user-message").nth(4).waitFor({ timeout: 15000 });
  // Hide both panels to measure the message at the full chat width.
  if ((await page.locator(".board-pane").count()) > 0) await page.click('button[aria-label="Board panel"]');
  await page.locator(".board-pane").waitFor({ state: "detached" });
  if ((await page.locator(".side-body").count()) > 0) await page.locator('.panel-toggles button[aria-label="Side panel"]').click();
  await page.locator(".side-body").first().waitFor({ state: "detached", timeout: 5000 });
  await page.mouse.move(5, 500);

  /**
   * One message as it's drawn, `spec` in Spec view: against the chat's column (so a scroll, or its scrollbar, isn't a move),
   * where its box is and how big, where its files, its name and its words are in it (and the room under its words), its
   * cards, its row under it, and the top of what's under it; and whether it's being edited, its row's buttons, its pencil and
   * Copy, its state shown.
   */
  const measure = (words, spec) =>
    page.evaluate(
      ({ words, spec }) => {
        const r = (v) => Math.round(v * 2) / 2;
        const inner = document.querySelector(".thread .messages:not([hidden]) .messages-inner");
        const { top: base, left: side, width: column } = inner.getBoundingClientRect();
        const holders = [...inner.querySelectorAll(spec ? ".spec-view > .spec-item" : ":scope > .user-message")];
        const holder = holders.find((el) => el.textContent.includes(words) || [...el.querySelectorAll("textarea")].some((t) => t.value.includes(words)));
        if (!holder) return null;
        const box = holder.querySelector(".message-row > .message");
        const editing = box.classList.contains("editing");
        const b = box.getBoundingClientRect();
        const inBox = (el) => el && { top: r(el.getBoundingClientRect().top - b.top), left: r(el.getBoundingClientRect().left - b.left) };
        const files = box.querySelector(editing ? ".message-edit-files" : ".message-attachments");
        const row = holder.querySelector(".message-row").getBoundingClientRect();
        const next = holder.nextElementSibling?.getBoundingClientRect();
        const mark = holder.querySelector(".spec-mark");
        return {
          editing,
          limit: r(column * 0.85),
          box: { top: r(b.top - base), height: r(b.height), left: r(b.left - side), right: r(b.right - side), width: r(b.width) },
          title: inBox(box.querySelector(".message-title")),
          // Where its words start: under its name, if it has one (inside its words' block when shown, over the field when edited).
          words: ((title, text) => ({ top: r((title ? title.getBoundingClientRect().bottom : text.getBoundingClientRect().top) - b.top), left: r(text.getBoundingClientRect().left - b.left), under: r(b.bottom - text.getBoundingClientRect().bottom) }))(box.querySelector(".message-title"), box.querySelector(editing ? "textarea" : ".message-text")),
          files: inBox(files),
          cards: files ? [...files.querySelectorAll(".file-card")].map((c) => ({ ...inBox(c), height: r(c.getBoundingClientRect().height) })) : [],
          below: r(row.bottom - b.bottom),
          next: next ? r(next.top - base) : null,
          buttons: [...holder.querySelectorAll(".message-edit-buttons button")].map((x) => x.textContent),
          // Where they are: from the box's left, and their end from its right (a box narrower than them: they end at its right).
          buttonsAt: holder.querySelector(".message-edit-buttons") && r(holder.querySelector(".message-edit-buttons").getBoundingClientRect().left - b.left),
          buttonsEnd: holder.querySelector(".message-edit-buttons") && r(holder.querySelector(".message-edit-buttons").getBoundingClientRect().right - b.right),
          others: holder.querySelectorAll(".message-edit, .message-copy").length,
          state: mark ? getComputedStyle(mark).visibility : null,
        };
      },
      { words, spec },
    );
  /** As it was, but for what's in its row (its buttons, its state): its box just where it was, as big, what's in it and under it too. */
  const steady = (a, b) => {
    const keep = (m) => ({ ...m, editing: undefined, buttons: undefined, buttonsAt: undefined, buttonsEnd: undefined, others: undefined, state: undefined });
    return same(keep(a), keep(b));
  };
  const lineHeight = (words, spec) =>
    page.evaluate(
      ({ words, spec }) => {
        const inner = document.querySelector(".thread .messages:not([hidden]) .messages-inner");
        const holder = [...inner.querySelectorAll(spec ? ".spec-view > .spec-item" : ":scope > .user-message")].find((el) => [...el.querySelectorAll("textarea")].some((t) => t.value.includes(words)));
        return parseFloat(getComputedStyle(holder.querySelector("textarea")).lineHeight);
      },
      { words, spec },
    );
  const item = (words, spec) =>
    page.locator(spec ? ".thread .messages:not([hidden]) .spec-view > .spec-item" : ".thread .messages:not([hidden]) .messages-inner > .user-message", { hasText: words }).first();

  for (const spec of [false, true]) {
    const view = spec ? "Spec view" : "Chat view";
    if (spec) {
      await pickSpecView(page, "Back to spec view");
      await page.locator(".thread .messages:not([hidden]) .spec-view > .spec-item").nth(3).waitFor({ timeout: 10000 });
      await page.mouse.move(5, 500);
      await sleep(300);
    }
    for (const [i, c] of CASES.entries()) {
      const what = `${view}, ${c.name}`;
      const before = await measure(c.words, spec);
      if (!before) {
        check(false, `${what}: it's drawn`);
        continue;
      }
      check(
        before.files === null ? !c.files : before.cards.length === c.files && (!c.title || !spec || before.title === null),
        `${what}: drawn with its ${c.files ? `${c.files} file${c.files > 1 ? "s" : ""} atop it, in its bubble` : "words alone"}`,
        before,
      );
      await item(c.words, spec).locator(".message").first().hover();
      await item(c.words, spec).locator(".message-edit").click();
      await page.locator(".thread .messages:not([hidden]) .message.editing textarea").waitFor({ timeout: 5000 });
      const editing = await measure(c.words, spec);
      check(
        !!editing && editing.editing && steady(before, editing),
        `${what}: edited, nothing moves: its files, ${c.title && !spec ? "its name, " : ""}its words just where they were in it, the box as big as the bubble was and where it was (at the column's right), the row under it as tall, what's under it where it was`,
        { before, editing },
      );
      check(
        // A bubble as wide as its words (the user's call, Dec 19) can be narrower than them: then they end at its right edge.
        !!editing && same(editing.buttons, ["Send", "Cancel"]) && (editing.buttonsAt === 0 || (editing.buttonsAt < 0 && editing.buttonsEnd === 0)) && editing.others === 0 && editing.state === (spec ? "visible" : null),
        `${what}: in its row, Send and Cancel alone at its left (a bubble narrower than them, ending at its right), the main one first (no pencil, no Copy${spec ? ", its state beside the bubble" : ""})`,
        editing && { buttons: editing.buttons, at: editing.buttonsAt, end: editing.buttonsEnd, others: editing.others, state: editing.state },
      );
      const field = page.locator(".thread .messages:not([hidden]) .message.editing textarea");
      if (c.words === "One line") {
        const original = await field.inputValue();
        await field.fill(original + " with several more words");
        const wider = await measure(c.words, spec);
        check(
          !!wider && wider.box.width > before.box.width && wider.box.width < wider.limit && wider.box.height === before.box.height && wider.box.right === before.box.right,
          `${what}: a longer line grows to the left before it wraps`,
          { before: before.box, wider: wider?.box },
        );
        await field.fill(original);
      }
      // A line typed at its end, shorter than its first (a bubble's as wide as its words, so a longer one widens it): the box a
      // line taller, nothing atop its words moved.
      const line = await lineHeight(c.words, spec);
      await page.keyboard.press("Shift+Enter");
      await page.keyboard.type("ok");
      await sleep(100);
      const grown = await measure(c.words, spec);
      const atop = (a, b) => same(a.words, b.words) && same(a.files, b.files) && same(a.title, b.title) && a.below === b.below;
      check(
        !!grown && grown.box.top === editing.box.top && grown.box.left === editing.box.left && grown.box.width === editing.box.width && Math.abs(grown.box.height - editing.box.height - line) <= 0.5 && atop(grown, editing),
        `${what}: a line typed, the box a line (${line}) taller, as wide, nothing atop its words moved`,
        { editing: editing.box, grown: grown?.box, line },
      );
      // At the width limit the box wraps, growing down instead of out.
      await page.keyboard.type(", and then a good many more words besides, typed on and on past the edge of the box, till at last they wrap onto a line of their own");
      const wrapped = await measure(c.words, spec);
      check(
        !!wrapped && wrapped.box.top === grown.box.top && wrapped.box.right === grown.box.right && Math.abs(wrapped.box.width - wrapped.limit) <= 0.5 && wrapped.box.height > grown.box.height && atop(wrapped, grown),
        `${what}: wraps at the width limit, keeping its right edge in place`,
        { grown: grown?.box, wrapped: wrapped?.box },
      );
      await field.fill(c.words);
      const shorter = await measure(c.words, spec);
      check(
        !!shorter && shorter.box.width === before.box.width && shorter.box.right === before.box.right,
        `${what}: a shorter draft returns to the original width`,
        { before: before.box, shorter: shorter?.box },
      );
      // Left by Escape or by Cancel, in turn.
      const leave = i % 2 === 0 ? "Escape" : "Cancel";
      if (leave === "Escape") await page.keyboard.press("Escape");
      else await page.locator(".thread .messages:not([hidden]) .message-edit-buttons button", { hasText: "Cancel" }).click();
      await page.waitForFunction(() => !document.querySelector(".thread .messages:not([hidden]) .message.editing"), null, { timeout: 5000 });
      await page.mouse.move(5, 500);
      await sleep(150);
      const after = await measure(c.words, spec);
      check(!!after && same(after, before), `${what}: ${leave}, all as it was`, { before, after });
    }
  }

  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
