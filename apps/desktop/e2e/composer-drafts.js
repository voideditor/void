// What's typed and pasted in an input box and not sent stays after a restart (an update's is one): a chat's and the board's,
// its words and a screenshot, each in its box from the first frame it's drawn in; sent, it's gone, and stays gone after
// another restart. Drafts of chats deleted and of worktrees gone go too, and what isn't a draft (docs/design.md, Drafts).
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { folderless } = require("./lib/folderless");
const { savedChats } = require("./lib/saved");

const BOARD = "no-project\0";
const chatWords = "Fix the totals on this screen";
const boardWords = "Plan the refund flow like this";

/** The stand-in agent answers at once. */
const answer = (app) => app.evaluate(({ app }) => {
  const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
  load("./cli-agents/codex").codex.run = async (_, turn) => turn.emit({ type: "text", delta: turn.ephemeral ? "Checkout" : "Done" });
});

/** A screenshot pasted into a box's field, as the clipboard has one: a PNG of its own color, so each box's is told apart. */
const paste = (field, color) => field.evaluate(async (el, color) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 300, height: 150 });
  const draw = canvas.getContext("2d");
  draw.fillStyle = color;
  draw.fillRect(0, 0, 300, 150);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  const clipboardData = new DataTransfer();
  clipboardData.items.add(new File([png], "Screenshot.png", { type: "image/png" }));
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
}, color);

/** A box as it is now: its words and its images' addresses. */
const boxNow = (composer) => composer.evaluate((box) => ({ text: box.querySelector("textarea").value, images: [...box.querySelectorAll(".file-card img")].map((img) => img.src) }));

/** In the page: the box `selector` as it's first drawn, not a frame later (watched for as it goes into the page). */
function watchFirst(selector) {
  window.firstDrawn = null;
  new MutationObserver((_, seen) => {
    const box = document.querySelector(selector);
    if (!box) return;
    seen.disconnect();
    window.firstDrawn = { text: box.querySelector("textarea").value, images: [...box.querySelectorAll(".file-card img")].map((img) => img.src) };
  }).observe(document, { childList: true, subtree: true });
}

/** The box `selector` as it's first drawn after `act`: in this page, or (`reload`) the next one. */
async function firstDrawn(page, selector, act, reload = false) {
  if (reload) await page.addInitScript(watchFirst, selector);
  else await page.evaluate(watchFirst, selector);
  await act();
  await page.locator(selector).waitFor();
  return page.evaluate(() => window.firstDrawn);
}

/** The drafts on disk, by their boxes (one written or deleted as they're read: as it was, or gone). */
function onDisk(data) {
  const folder = path.join(data, "composer-drafts");
  if (!fs.existsSync(folder)) return {};
  return Object.fromEntries(fs.readdirSync(folder).filter((name) => name.endsWith(".json")).flatMap((name) => {
    try {
      const draft = JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));
      return [[draft.key, draft]];
    } catch (err) {
      if (err.code === "ENOENT") return [];
      throw err;
    }
  }));
}

async function until(check, what) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(50);
  }
  assert.fail(what);
}

test("a chat's and the board's drafts, words and a pasted screenshot, stay after a restart till they're sent", async (t) => {
  const first = await folderless(t);
  await answer(first.app);
  const { page } = first;
  const board = page.locator(".new-chat .composer");
  const chat = page.locator(".thread-composer .composer");

  // What an earlier version kept of the board's box (its words alone, in the page's storage) is there, kept with the rest.
  await page.evaluate((key) => localStorage.setItem("new-chat-drafts", JSON.stringify({ [key]: "Words an earlier version kept" })), BOARD);
  await page.reload();
  await board.waitFor();
  assert.deepEqual(await boxNow(board), { text: "Words an earlier version kept", images: [] });
  assert.equal(await page.evaluate(() => localStorage.getItem("new-chat-drafts")), null);

  // A chat, then words and a screenshot in its box, and others in the board's, none sent.
  await board.locator("textarea").fill("Start on the checkout");
  await board.locator("textarea").press("Enter");
  await page.locator(".thread .reply").getByText("Done").waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  await chat.locator("textarea").fill(chatWords);
  await paste(chat.locator("textarea"), "#238baf");
  await chat.locator(".file-card img").waitFor();
  const inChat = await boxNow(chat);
  await page.locator(".page-title .crumb").click();
  await board.locator("textarea").fill(boardWords);
  await paste(board.locator("textarea"), "#d9480f");
  await board.locator(".file-card img").waitFor();
  const onBoard = await boxNow(board);
  assert.equal(inChat.images.length, 1);
  assert.equal(onBoard.images.length, 1);
  assert.notEqual(inChat.images[0], onBoard.images[0]);
  assert.ok(inChat.images[0].startsWith("data:image/png;base64,"));
  // Quit at once: what's not written yet is, as the app quits.
  await first.app.close();
  const saved = onDisk(first.data);
  assert.deepEqual(Object.keys(saved).sort(), [BOARD, id].sort());
  assert.deepEqual([saved[id].text, saved[id].files.map((f) => f.url)], [chatWords, inChat.images]);
  assert.deepEqual([saved[BOARD].text, saved[BOARD].files.map((f) => f.url)], [boardWords, onBoard.images]);
  assert.deepEqual(first.errors, []);

  // Restarted: each box has its own, from the first frame it's drawn in (the board's, the window's first; the chat's, as it's opened).
  const second = await first.relaunch();
  await answer(second.app);
  const next = second.page;
  const nextBoard = next.locator(".new-chat .composer");
  const nextChat = next.locator(".thread-composer .composer");
  assert.deepEqual(await boxNow(nextBoard), onBoard);
  assert.deepEqual(await firstDrawn(next, ".new-chat .composer", () => next.reload(), true), onBoard);
  assert.deepEqual(await firstDrawn(next, ".thread-composer .composer", () => next.locator(`.kanban .task-row[data-key="${id}"]`).click()), inChat);

  // Sent: gone from its box, and from the disk; the other box keeps its own till it's sent too.
  await nextChat.locator("textarea").press("Enter");
  await next.locator(".thread .reply").getByText("Done").nth(1).waitFor();
  assert.deepEqual(await boxNow(nextChat), { text: "", images: [] });
  const sent = savedChats(second.data).find((c) => c.id === id).messages.find((m) => m.text === chatWords);
  assert.deepEqual(sent.parts.filter((p) => p.type === "file").map((p) => p.url), inChat.images);
  await until(() => !(id in onDisk(second.data)), "The chat's draft stayed on disk after it was sent");
  assert.ok(BOARD in onDisk(second.data));
  await next.locator(".page-title .crumb").click();
  assert.deepEqual(await boxNow(nextBoard), onBoard);
  await nextBoard.locator("textarea").press("Enter");
  await next.locator(".thread-composer textarea").waitFor();
  assert.deepEqual(await boxNow(nextChat), { text: "", images: [] });
  await until(() => savedChats(second.data).some((c) => c.id !== id), "The board's task wasn't made");
  const made = savedChats(second.data).find((c) => c.id !== id).messages[0];
  assert.deepEqual([made.text, made.parts.filter((p) => p.type === "file").map((p) => p.url)], [boardWords, onBoard.images]);
  await until(() => Object.keys(onDisk(second.data)).length === 0, "The board's draft stayed on disk after it was sent");
  // Polled: page.waitForFunction takes an async predicate's promise for a truthy answer.
  await until(async () => (await next.evaluate(() => window.api.getState())).replying.length === 0, "The replies didn't end before the quit");
  assert.deepEqual(second.errors, []);
  await second.app.close();

  // And after another restart, they don't come back.
  const third = await second.relaunch();
  assert.deepEqual(await boxNow(third.page.locator(".new-chat .composer")), { text: "", images: [] });
  await third.page.locator(`.kanban .task-row[data-key="${id}"]`).click();
  assert.deepEqual(await boxNow(third.page.locator(".thread-composer .composer")), { text: "", images: [] });
  assert.deepEqual(third.errors, []);
});

test("drafts of chats deleted and worktrees gone go, as do files that aren't drafts", async (t) => {
  const first = await folderless(t);
  await answer(first.app);
  const { page, data } = first;
  await page.locator(".new-chat textarea").fill("Start on the checkout");
  await page.locator(".new-chat textarea").press("Enter");
  await page.locator(".thread .reply").getByText("Done").waitFor();
  const id = await page.locator(".thread[data-chat]").getAttribute("data-chat");
  const chat = page.locator(".thread-composer textarea");
  await chat.fill("Words for a chat about to go");
  await until(() => onDisk(data)[id]?.text === "Words for a chat about to go", "The chat's draft wasn't written");

  // Deleted, its draft goes with it.
  await page.locator(".page-title .crumb").click();
  await page.evaluate((id) => window.api.deleteThread(id), id);
  await until(() => !(id in onDisk(data)), "A deleted chat's draft stayed");
  await first.app.close();

  // At start, those of chats and worktrees gone, and anything else there, are deleted; the board's of a new worktree stays.
  const folder = path.join(data, "composer-drafts");
  const gone = randomUUID();
  const worktree = `${BOARD}${path.join(data, "no-such-worktree")}`;
  const boardFile = (key) => `board-${createHash("sha256").update(key).digest("hex").slice(0, 32)}.json`;
  const write = (name, value) => fs.writeFileSync(path.join(folder, name), typeof value === "string" ? value : JSON.stringify(value));
  fs.mkdirSync(folder, { recursive: true });
  write(`${gone}.json`, { key: gone, text: "A chat that's gone", files: [] });
  write(boardFile(worktree), { key: worktree, text: "A worktree that's gone", files: [] });
  write(boardFile(BOARD), { key: BOARD, text: "Still wanted", files: [{ type: "file", mediaType: "text/plain", url: "https://example.com/a.txt" }] });
  write("half.json", "{\"key\":");
  // One left half written by a crash (one being written now, by another app on the same folder, is left alone).
  const left = `${randomUUID()}.json.${randomUUID()}.tmp`;
  write(left, "{}");
  fs.utimesSync(path.join(folder, left), new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000));
  const second = await first.relaunch();
  await second.page.locator(".new-chat").waitFor();
  // The one with a file that isn't the app's (not a data URL) isn't taken either.
  assert.deepEqual(fs.readdirSync(folder), []);
  assert.deepEqual(await boxNow(second.page.locator(".new-chat .composer")), { text: "", images: [] });
  write(boardFile(BOARD), { key: BOARD, text: "Still wanted", files: [] });
  await second.app.close();
  const third = await second.relaunch();
  assert.equal(await third.page.locator(".new-chat textarea").inputValue(), "Still wanted");
  assert.deepEqual(fs.readdirSync(folder), [boardFile(BOARD)]);
  assert.deepEqual([...first.errors, ...second.errors, ...third.errors], []);
});
