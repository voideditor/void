// Alignment in the chat and the column beside it, to the pixel, light and dark: each icon (chevron,
// dot, chip) centered on the lowercase letters beside it, none before a line's words; a question's
// numbers in their rows' middle, where its words start; short messages at the column's right with
// their controls below; a run of tool calls' lines in a box under its title; a background around
// what it holds, with as much room each side; buttons in a bar the same size, on one line; an input
// box's buttons 28, on one line, all of it on whole device pixels with a side chat beside the
// chat too, drawn at 2x and then, in an app of its own, at 1x (boxButtons). Where words sit is read
// from layout (a zero-size box on their baseline) and the font's x-height, on the device's pixels as
// they're drawn; within 0.5px.
// Usage: node e2e/align-chat.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "align-chat");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const WT = path.join(WORK, "demo-work");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Within half a pixel, each of them. */
const near = (values) => values.length > 0 && values.every((v) => typeof v === "number" && Math.abs(v) <= 0.5);

// ---- a conversation in a worktree with changes and a separate task on main
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [path.join(DATA, "threads"), BIN, REPO, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
const write = (root, file, text) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
write(REPO, "README.md", "# Demo\n\nHow to run it.\n");
write(REPO, "src/app.ts", "export const step = (n: number) => n + 1;\n");
write(REPO, "src/util/start.ts", "export function start() {}\n");
write(REPO, "AGENTS.md", "# Agents\n\nRun the tests before you commit.\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-q", "-b", "work", WT);
write(WT, "src/settings/page.tsx", "export function SettingsPage() {\n  return null;\n}\n");
git(WT, "add", ".");
git(WT, "commit", "-qm", "Add the settings page");
write(WT, "README.md", "# Demo\n\nHow to run it: npm start.\n");
write(WT, "notes.txt", "a new file\n");
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const at = Date.now() - 60 * 60_000;
let n = 0;
const call = (name, input, extra = {}) => ({ type: `tool-${name}`, toolCallId: `c-${++n}`, state: "output-available", input, output: "ok", ...extra });
const thread = (id, title, messages, minutes, extra = {}) =>
  fs.writeFileSync(
    path.join(DATA, "threads", `${id}.json`),
    JSON.stringify({ id, projectId: "p-demo", worktreePath: WT, worktreeLabel: "work", title, createdAt: at + minutes * 60_000, updatedAt: at + minutes * 60_000, readAt: Date.now(), messages: messages.map((m, i) => ({ id: `m-${++n}`, createdAt: at + minutes * 60_000 + i, ...m })), ...extra }),
  );
const plan = { type: "file", mediaType: "text/plain", filename: "plan.md", url: `data:text/plain;base64,${Buffer.from("# Plan\n").toString("base64")}` };
thread("aaaaaaaa-0000-4000-8000-000000000001", "Conversation", [
  { role: "user", viaChat: { id: "bbbbbbbb-0000-4000-8000-000000000002", title: "Short messages" }, text: "Ready to plan." },
  { role: "user", text: "Plan it", parts: [plan, { type: "text", text: "Plan it" }] },
  {
    role: "assistant",
    text: "",
    parts: [
      { type: "text", text: "First:\n\n```bash\nnpm test\n```", state: "done" },
      call("bash", { command: "npm test" }),
      call("bash", { command: "git status" }),
      call("read_file", { path: "src/app.ts" }),
      { type: "text", text: "Then:", state: "done" },
      { type: "tool-bash", toolCallId: `c-${++n}`, state: "output-error", input: { command: "npm run lint" }, errorText: "Lint failed." },
      call("todo_write", { todos: [{ content: "Read the code", status: "completed" }, { content: "Run the tests", status: "in_progress" }, { content: "Write it up", status: "pending" }] }),
    ],
  },
], 1);
thread("bbbbbbbb-0000-4000-8000-000000000002", "Short messages", [
  { role: "user", text: "Plan the app" },
  { role: "assistant", text: "Here is a plan." },
  ...Array.from({ length: 10 }, (_, i) => ({ role: "user", text: `Item ${i + 1}` })),
], 2, { worktreePath: REPO, worktreeLabel: "main" });
thread("cccccccc-0000-4000-8000-000000000003", "Asks", [{ role: "user", text: "Asks" }], 3);
// The data as it is now, for the app drawn at 1x (boxButtons), started once the 2x one's done with its own.
const DATA_1X = path.join(WORK, "data-1x");
fs.cpSync(DATA, DATA_1X, { recursive: true });

/** In the page: where words and icons sit, as drawn. */
const HELPERS = () => {
  const snap = (v) => Math.round(v * devicePixelRatio) / devicePixelRatio;
  const canvas = document.createElement("canvas").getContext("2d");
  const fonts = new Map();
  /** The font's ascent as layout has it (from a zero-size box on the baseline), and its x-height. */
  const font = (el) => {
    const s = getComputedStyle(el);
    const key = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    if (!fonts.has(key)) {
      const host = document.createElement("div");
      host.style.cssText = `position:fixed;left:0;top:0;visibility:hidden;white-space:nowrap;font:${key};line-height:40px`;
      host.innerHTML = '<span style="display:inline-block;width:0;height:0"></span><span>x</span>';
      document.body.append(host);
      const range = document.createRange();
      range.selectNodeContents(host.lastChild);
      canvas.font = key;
      fonts.set(key, { ascent: host.firstChild.getBoundingClientRect().top - range.getClientRects()[0].top, x: canvas.measureText("x").actualBoundingBoxAscent });
      host.remove();
    }
    return fonts.get(key);
  };
  const firstText = (el) => document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) }).nextNode();
  /** Words' first line: its baseline, its lowercase letters' middle, its left. */
  const words = (el) => {
    const node = firstText(el);
    const f = font(node.parentElement);
    const range = document.createRange();
    const i = node.textContent.search(/\S/);
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getClientRects()[0];
    const baseline = snap(r.top + f.ascent);
    return { baseline, xMid: baseline - f.x / 2, left: r.left };
  };
  /** A box as painted, on the device's pixels. */
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const top = snap(r.top), bottom = snap(r.bottom), left = snap(r.left), right = snap(r.right);
    return { top, bottom, left, right, mid: (top + bottom) / 2, center: (left + right) / 2 };
  };
  const round = (v) => Math.round(v * 100) / 100;
  window.__align = {
    words,
    box,
    /** An icon's middle against the words' lowercase letters' middle. */
    off: (icon, text) => round(box(icon).mid - words(text).xMid),
    /** How far something's middle is from its background's. */
    centered: (bg, content) => round(box(content).mid - box(bg).mid),
    round,
  };
};

/** In the page: the round buttons of each box in `boxes` (by selector), and with `chat`, the chat's ↓, split and messages' column. */
const ROUND = ([boxes, chat]) => {
  const dpr = devicePixelRatio;
  const q = (s, root = document) => root.querySelector(s);
  const rect = (el) => el.getBoundingClientRect();
  const whole = (el) => [rect(el).left, rect(el).top, rect(el).right, rect(el).bottom].every((v) => Math.abs(v * dpr - Math.round(v * dpr)) < 0.01);
  const drawn = {};
  const round = {};
  for (const [name, selector] of Object.entries(boxes)) {
    const box = q(selector);
    const buttons = [".composer-add", ".dictation", ".send"].map((s) => q(s, box));
    const line = [...buttons, q(".composer-actions > .pill", box)].filter(Boolean);
    round[name] = { sizes: buttons.map((b) => [rect(b).width, rect(b).height]), corners: buttons.map((b) => getComputedStyle(b).borderTopLeftRadius), marks: buttons.map((b) => rect(q("svg", b)).width), fromBottom: line.map((b) => rect(box).bottom - (rect(b).top + rect(b).bottom) / 2) };
    drawn[name] = [box, ...buttons, ...buttons.map((b) => q("svg", b))];
  }
  const got = { round };
  if (chat) {
    const inner = q(".main-pane .messages:not([hidden]) .messages-inner"), down = q(".main-pane .scroll-down.shown"), box = q(boxes.chat);
    Object.assign(drawn, { panes: [...document.querySelectorAll(".main-split > [data-panel]")], column: [inner], down: [down, q("svg", down)] });
    Object.assign(got, { down: [rect(down).width, rect(down).height], column: [rect(inner).left - rect(box).left, rect(box).right - rect(inner).right] });
  }
  got.off = Object.entries(drawn).flatMap(([name, els]) => els.flatMap((el, i) => (whole(el) ? [] : [`${name} ${i}: ${JSON.stringify(rect(el))}`])));
  return got;
};

/**
 * In the page: the chat's ↓'s outline (docs/design.md, Scrolled up): how many device pixels wide it's drawn, its color and
 * --edge-strong's, and how far the ring it draws over its own fill is from the chat's color under it, the most a channel's off.
 */
const DOWN_LOOK = () => {
  const down = document.querySelector(".main-pane .scroll-down.shown");
  const style = getComputedStyle(down);
  const probe = document.body.appendChild(document.createElement("div"));
  probe.style.color = "var(--edge-strong)";
  const token = getComputedStyle(probe).color;
  probe.remove();
  const rgba = (c) => {
    const [r, g, b, a = 1] = c.match(/[\d.]+/g).map(Number);
    return { r, g, b, a };
  };
  let under = down.parentElement;
  while (under && rgba(getComputedStyle(under).backgroundColor).a === 0) under = under.parentElement;
  const chat = rgba(getComputedStyle(under ?? document.body).backgroundColor);
  const line = rgba(style.borderTopColor), fill = rgba(style.backgroundColor);
  const apart = Math.max(...["r", "g", "b"].map((k) => Math.abs(line[k] * line.a + fill[k] * (1 - line.a) - chat[k])));
  return { pixels: parseFloat(style.borderTopWidth) * devicePixelRatio, color: style.borderTopColor, token, apart: Math.round(apart) };
};

/**
 * The ↓'s outline in light and dark, the app's theme put back after (Mathew's call, Jan 2: "subtle outline that doesn't blend into bg so
 * u can see it", "like .5px"): a hairline, one device pixel at 2x and at 1x, of --edge-strong, the ring it draws 40 or more off the
 * chat's color (the 1px --border it had was 18 off in dark, 33 in light).
 */
async function downOutline(page, scale) {
  // The app's theme, not Playwright's light: the 1x app's page is never let go of it otherwise. Put back after, as each app had
  // it: the 2x app's let go of at launch, the 1x app's Playwright's light, so the rest of its pass is drawn as before.
  await page.emulateMedia({ colorScheme: null });
  const was = await page.evaluate(() => window.api.getTheme());
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => window.api.setTheme(t), theme);
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
    const got = await page.evaluate(DOWN_LOOK);
    check(got.pixels === 1 && got.color === got.token && got.apart >= 40, `${scale}, ${theme}: the ↓'s outline a hairline (one device pixel) of --edge-strong, seen on the chat's color`, got);
  }
  await page.evaluate((t) => window.api.setTheme(t), was);
  if (scale === "1x") await page.emulateMedia({ colorScheme: "light" });
}

/**
 * The input boxes' buttons (docs/design.md, Aligned to the pixel; the user's call, Jan 1: "need these buttons to be very
 * perfectly aligned nothing weird, pixel perfect"), drawn at `scale`: with a side chat in the column beside the chat, at widths
 * the split's percents come to fractions of a pixel at; with no column, the room round the box odd and even; then the board's
 * box. The +, the mic and Send 28 (Mathew's call, Jan 2: "send and dictate butons should be 28 not 26 i think"), the mic and Send
 * circles, the + an icon button's rounded square ("the + button bg hover should be rounded sqaure bg like before not cirlce"),
 * their middles (and Just me's) on one line, 22 from the box's bottom, the ↓ 28 too;
 * the split's panes, each box, their buttons and marks, the ↓ and the messages' column on whole device pixels (at 2x a half
 * pixel is a whole one: hence 1x too), the column --bar-past (20) in from the box at both sides. In Short messages, long
 * enough to scroll up from its end, so it shows its ↓, its outline checked in light and dark there (downOutline).
 */
async function boxButtons(app, page, scale) {
  const project = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main");
  await project.click();
  await page.locator('.kanban .task-row[data-title="Short messages"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Short messages");
  await page.locator('.main-tab-item[data-place="Main agent"] .main-tab').click();
  await page.locator('.main-header .main-tab-item.selected[data-place="Main agent"]').waitFor();
  const sidePanel = page.locator('.panel-toggles button[aria-label="Side panel"]');
  await sidePanel.click();
  if ((await page.locator(".side-new-option").count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
  await openByHand(page);
  await page.locator(".side-new-option", { hasText: "Side Chat" }).click();
  await page.locator('[data-pane="side"] .thread-composer [role=textbox]').waitFor();
  const scroller = page.locator(".main-pane .messages:not([hidden])");
  const size = async (width) => {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows()[0].setContentSize(width, 540), width);
    await page.waitForFunction((width) => innerWidth === width && innerHeight === 540, width);
  };
  const checked = (where, got, count) => {
    const sizes = Object.values(got.round).flatMap((b) => b.sizes);
    check(sizes.length === count && sizes.every(([w, h]) => w === 28 && h === 28) && (!got.down || got.down.every((n) => n === 28)), `${where}: the +, the mic and Send 28 in each box${got.down ? ", the ↓ 28 too" : ""}`, got);
    check(Object.values(got.round).every((b) => b.corners.join() === "6px,50%,50%"), `${where}: the + a rounded square (6), the mic and Send circles`, got.round);
    check(Object.values(got.round).every((b) => b.marks.join() === "16,20,16"), `${where}: their marks 16, 20 and 16`, got.round);
    check(Object.values(got.round).every((b) => b.fromBottom.every((d) => d === 22)), `${where}: their middles${count === 3 && !got.down ? " and Just me's" : ""} on one line, 22 from the box's bottom`, got.round);
    check(got.off.length === 0, `${where}: ${got.down ? "the split's panes, each box, their buttons and marks, the ↓ and the messages' column" : "the box, its buttons and their marks"} on whole device pixels`, got.off);
    if (got.column) check(got.column.every((inset) => inset === 20), `${where}: the messages' column 20 in from the box at both sides`, got.column);
  };
  for (const [width, beside] of [[1400, true], [1333, true], [1517, true], [1400, false], [1401, false]]) {
    if (!beside && (await page.locator(".main-split > .split-handle").count())) {
      await sidePanel.click();
      await page.locator(".main-split > .split-handle").waitFor({ state: "detached" });
    }
    await size(width);
    // From its end, scrolled up by the wheel, as a person would: the chat lets go of its end (as it wouldn't for a scroll of the
    // page's own while it's keeping up with the window's resizing), and shows its ↓.
    await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const chat = await scroller.boundingBox();
    await page.mouse.move(chat.x + chat.width / 2, chat.y + chat.height / 2);
    await page.mouse.wheel(0, -1000);
    await page.locator(".main-pane .scroll-down.shown").waitFor();
    const boxes = { chat: ".main-pane .thread-composer .composer-box", ...(beside && { "side chat": '[data-pane="side"] .thread-composer .composer-box' }) };
    const got = await page.evaluate(ROUND, [boxes, true]);
    if (width === 1400 && beside) await downOutline(page, scale);
    await page.locator(".main-pane .scroll-down.shown").click();
    checked(`${scale}, at ${width} wide${beside ? ", a side chat beside it" : ""}`, got, beside ? 6 : 3);
  }
  await project.click();
  await page.locator(".kanban .new-chat .composer-box").waitFor();
  for (const width of [1400, 1401]) {
    await size(width);
    checked(`${scale}, the board's box at ${width} wide`, await page.evaluate(ROUND, [{ board: ".kanban .new-chat .composer-box" }, false]), 3);
  }
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
}

(async () => {
  // Dictation's mocked, so every box has its mic.
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", "--mock-dictation", RETINA], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(HELPERS);
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const themes = async (name, measure) => {
    for (const theme of ["light", "dark"]) {
      await page.evaluate((t) => window.api.setTheme(t), theme);
      await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
      await sleep(200);
      await measure(theme);
      await shot(`${name}-${theme}`);
    }
  };
  // The project's row in the sidebar opens its Kanban.
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  // Conversation and Short messages each have a board row. Asks is an agent on Conversation.
  const open = async (title) => {
    const task = title === "Asks" ? "Conversation" : title;
    const tab = title === "Asks" ? "Agent 1" : "Main agent";
    await projectRow.locator(".row-main").click();
    await page.locator(`.kanban .task-row[data-title="${task}"]`).click();
    await page.waitForFunction((task) => document.querySelector(".page-title .bar-title")?.textContent === task, task);
    await page.locator(`.main-tab-item[data-place="${tab}"] .main-tab`).click();
    await page.locator(`.main-header .main-tab-item.selected[data-place="${tab}"]`).waitFor();
  };

  // ---- a conversation: tool calls' lines, a run of them, a checklist, files sent, a shell block, the composer
  await open("Conversation");
  await page.locator(".messages .reply .tool-group").first().waitFor({ timeout: 10000 });
  await page.locator(".reply .tool-group > .tool-group-head").first().click();
  await page.locator(".reply .tool-group-body .tool-call-head").first().waitFor();
  // Its plan, its turn over, a line in its reply's second run, not a box (the user's call, Dec 31: "also when stopped the plan
  // shouldnt show up"): that run opened, and the line, to its steps as they were.
  await page.locator(".reply .tool-group > .tool-group-head").nth(1).click();
  await page.locator(".reply .tool-group-body .todo > .tool-call-head").click();
  await page.locator(".reply .todo .todo-step").first().waitFor();
  await themes("conversation", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const heads = [...document.querySelectorAll(".messages :is(.tool-call-head, .tool-group-head, .chat-message-head)")];
      const group = q(".messages .tool-group");
      const row = q(".messages .chat-message.incoming");
      const message = q(".chat-message-head", row), link = q(".chat-link", message), caret = q(".caret", message);
      // The chat's name cut short (its words, in the link), its arrow kept after it, both before the caret (the user's call, Dec
      // 22: links to chats with "link indicator icon simple arrow thing").
      const name = q(".label", link);
      row.style.width = "180px";
      const narrow = name.clientWidth > 0 && name.scrollWidth > name.clientWidth && getComputedStyle(name).textOverflow === "ellipsis" && a.box(q(".away", link)).right <= a.box(caret).left && a.box(caret).right <= a.box(row).right;
      row.style.removeProperty("width");
      const label = (h) => q(".tool-call-title, .tool-group-title, .chat-message-route", h);
      const body = q(".tool-group-body", group);
      const inside = a.box(body).left + parseFloat(getComputedStyle(body).borderLeftWidth);
      return {
        // Every line starts with its words, no icon before them (the user's calls, Dec 22: "Remove the icon to the left of
        // Edited... etc those colapsible lines", "dont start with a link or number or icon"); what's after them, a failed
        // call's mark, on their lowercase letters' middle, as carets are.
        first: heads.filter((h) => h.firstElementChild !== label(h)).map((h) => h.textContent),
        icons: heads.flatMap((h) => [...h.querySelectorAll(":scope > svg:not(.caret)")].map((svg) => a.off(svg, label(h)))),
        chevrons: heads.flatMap((h) => [...h.querySelectorAll(".caret")].map((c) => a.off(c, label(h)))),
        narrow,
        disclosure: [a.box(message).right - a.box(caret).right, message.offsetHeight - q(".tool-group-head", group).offsetHeight],
        // Opened, a run's lines in a box under its line, never along a rule (the user's call, Dec 22: "for dropdown subitems
        // never use quote lines |"): the box's edge where the line's words start; its lines 12 in from its hairline, as they are outside
        // it (Andrew's call, Dec 29), so all in one column.
        runLines: [...body.querySelectorAll(":scope > * > .tool-call-head")].flatMap((h) => [a.round(a.box(h).left - inside - 12), a.round(a.words(label(h)).left - a.box(h).left), h.offsetHeight - q(".tool-group-head", group).offsetHeight]),
        box: a.round(a.box(body).left - a.words(q(".tool-group-title", group)).left),
        steps: [...document.querySelectorAll(".messages .reply .todo .todo-step")].map((s) => a.off(q(":scope > svg", s), q(":scope > span", s))),
        // A file sent, as its card: its icon, and its words (its name over what it is), each on the card's middle.
        sentFile: a.centered(q(".messages .file-card-open"), q(".messages .file-card-open > svg")),
        sentFileInChip: a.centered(q(".messages .file-card-open"), q(".messages .file-card-words")),
        // A one-line command's Run in terminal and Copy at its top right, on its line, as every code block's Copy is (the user's
        // call, Dec 31: "do whatever is standard / looks best"): their row's middle on its line's lowercase letters' middle and 8 from
        // its right; 0 when so.
        runButton: (() => {
          const block = q(".messages .code-block.runnable");
          const actions = a.box(q(".code-block-actions", block));
          const words = a.words(q("code", block));
          return Math.abs(actions.mid - words.xMid) <= 1.5 ? a.round(a.box(block).right - actions.right - 8) : 99;
        })(),
      };
    });
    // The composer's text, none in it yet: its line's baseline worked out from its box.
    const send = await page.evaluate(() => {
      const a = window.__align;
      const area = document.querySelector(".thread-composer [role=textbox]");
      const s = getComputedStyle(area);
      const mark = document.createElement("div");
      mark.style.cssText = `position:fixed;visibility:hidden;font:${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily};line-height:${s.lineHeight};white-space:nowrap`;
      mark.innerHTML = '<span style="display:inline-block;width:0;height:0"></span>x';
      const r = area.getBoundingClientRect();
      mark.style.top = `${r.top + parseFloat(s.borderTopWidth) + parseFloat(s.paddingTop)}px`;
      mark.style.left = `${r.left}px`;
      document.body.append(mark);
      const xMid = a.words(mark).xMid;
      mark.remove();
      const send = a.box(document.querySelector(".thread-composer .send")), box = a.box(document.querySelector(".thread-composer .composer-box"));
      // ↑ on the line's lowercase letters' middle; its button as far in from the box's right as from its top and bottom.
      return { off: a.round(a.box(document.querySelector(".thread-composer .send svg")).mid - xMid), inset: [send.top - box.top, box.bottom - send.bottom, box.right - send.right] };
    });
    check(got.first.length === 0 && near(got.icons) && near(got.chevrons), `${theme}: tool and message lines start with their words, no icon before them; a failed call's mark and carets centered on lowercase letters`, { first: got.first, icons: got.icons, chevrons: got.chevrons });
    check(near(got.disclosure), `${theme}: a received message's header stops at the caret and is as tall as a tool group's`, got.disclosure);
    check(got.narrow, `${theme}: the chat name truncates before its arrow and the caret in a narrow chat`);
    check(near(got.runLines) && near([got.box]), `${theme}: a run's lines in a box under its line, its edge where the line's words start, its lines 12 in, as tall as one outside it`, { runLines: got.runLines, box: got.box });
    check(near(got.steps), `${theme}: a checklist's icons on their steps' lowercase letters' middle`, got.steps);
    check(near([got.sentFile, got.sentFileInChip]), `${theme}: a file sent, as its card: its icon and its words (name over what it is) on the card's middle`, { icon: got.sentFile, words: got.sentFileInChip });
    check(near([got.runButton]), `${theme}: a shell block's run and copy buttons at its top right, on its line, 8 from its right`, got.runButton);
    check(near([send.off]) && new Set(send.inset).size === 1, `${theme}: the composer's ↑ on its line's lowercase letters' middle, as far in from the box's right as from its top and bottom`, send);
  });

  // ---- questions waiting at the end of the chat, one at a time in a box (the user's calls, Dec 22: "dont show all the
  // questions at once", "instead 1 2 3 4"): each option's number on its circle in the middle of its row, its left edge where
  // the question's words start, 10 before the option's words; Something else's typed words where an option's are; "‹ 1 of 2 ›"
  // in its last row, its arrows on its words' lowercase letters' middle
  await open("Asks");
  const asked = { questions: [{ question: "Which store?", header: "Store", options: [{ label: "Zustand", description: "Small" }, { label: "Redux" }] }, { question: "Which router?", header: "Router", options: [{ label: "TanStack" }, { label: "React Router" }] }] };
  await page.fill(".thread-composer [role=textbox]", `/tool ask_user_options ${JSON.stringify(asked)}`);
  await page.press(".thread-composer [role=textbox]", "Enter");
  await page.locator(".asks .question-option").first().waitFor({ timeout: 15000 });
  await themes("questions", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const shown = q(".asks .asks-page:not([hidden])");
      const title = a.words(q(".asks-title", shown));
      const rows = [...shown.querySelectorAll(".question-option")];
      // Something else, the last option: what's typed in it against an option's words (a field has no words to measure, so
      // its box: no padding, no border).
      const own = q(".question-option-other", shown);
      const place = (row) => a.box(q(".question-place", row));
      // Over the box, the orange dot, then what it waits for (Andrew's latest call, Jan 1).
      const head = q(".asks-head", shown), dot = q(":scope > .activity-dot", head), waits = q(":scope > span:not(.activity-dot)", head);
      return {
        head: { first: head.firstElementChild === dot, at: [a.round(a.box(waits).left - a.box(dot).right - 8), a.off(dot, waits)] },
        middles: rows.map((row) => a.centered(row, q(".question-place", row))),
        columns: [
          ...rows.map((row) => a.round(place(row).left - title.left)),
          ...rows.filter((row) => row !== own).map((row) => a.round(a.words(q(".question-option-label", row)).left - place(row).right - 10)),
          a.round(a.box(q(".question-other", own)).left - a.words(q(".question-option-label", rows[0])).left),
        ],
        last: q(".question-options > :last-child", shown) === own,
        pager: [...shown.querySelectorAll(".asks-place svg")].map((svg) => a.off(svg, q(".asks-count", shown))),
      };
    });
    check(got.middles.length === 3 && near(got.middles), `${theme}: a question's numbers, Something else's too, in the middle of their rows`, got.middles);
    check(got.last && near(got.columns), `${theme}: the numbers where the question's words start, 10 before their options' words; Something else the last, what's typed in it where an option's words are`, got);
    check(got.pager.length === 2 && near(got.pager), `${theme}: "‹ 1 of 2 ›" in the box's last row, its arrows on its words' lowercase letters' middle`, got.pager);
    check(got.head.first && near(got.head.at), `${theme}: over the box, the orange dot, then what it waits for, 8 after it, the dot on its words' lowercase letters' middle`, got.head);
  });
  // Skip passes over the question shown; past the last, none's left, and the box goes.
  await page.locator('.asks button:text-is("Skip")').click();
  await page.locator(".asks .asks-title", { hasText: "Which router?" }).waitFor();
  await page.locator('.asks button:text-is("Skip")').click();
  await page.locator(".asks").waitFor({ state: "hidden" });

  // ---- short messages, Copy and Reset to here right under each, Reset where Edit was (the user's call, Dec 23: "get rid of the
  // pencil, replace it with this reset button"); those sent one after another 2 apart, as a queue's ("spacing should be same as
  // in queue if user sends messages one after the other"), each with the next right under it having its buttons at its left
  // ("buttons should normally go immediately below messages, except if in stack the non-bottommost ones should get it to the left")
  await open("Short messages");
  await page.locator(".messages:not([hidden]) .messages-inner > .user-message").nth(10).waitFor({ timeout: 10000 });
  await themes("short-messages", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const inner = document.querySelector(".messages:not([hidden]) .messages-inner");
      const column = a.box(inner);
      const out = { right: [], widths: [], left: [], below: [], apart: [] };
      for (const item of inner.querySelectorAll(":scope > .user-message")) {
        const before = item.previousElementSibling;
        if (before?.matches(".user-message")) out.apart.push(a.round(a.box(item.querySelector(".message")).top - a.box(before.querySelector(".message")).bottom));
        const [bubble, reset, copy] = [".message", ".message-reset", ".message-copy"].map((s) => a.box(item.querySelector(s)));
        out.right.push(a.round(bubble.right - column.right));
        // Each short message as wide as its words, however few: its padding and words, nothing more.
        const message = item.querySelector(".message");
        const words = document.createRange();
        words.selectNodeContents(message.querySelector(".message-text"));
        const pad = getComputedStyle(message);
        out.widths.push(a.round(bubble.right - bubble.left - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight) - words.getBoundingClientRect().width));
        if (item.nextElementSibling?.matches(".user-message")) out.left.push([a.round(bubble.left - reset.right - 4), a.round(reset.left - copy.right - 4), a.round(reset.mid - bubble.mid), a.round(copy.mid - bubble.mid)]);
        else out.below.push([a.round(reset.top - bubble.bottom - 4), a.round(bubble.right - reset.right), a.round(reset.left - copy.right - 4), a.round(reset.mid - copy.mid)]);
      }
      return out;
    });
    check(got.right.length === 11 && near(got.right) && got.widths.every((spare) => Math.abs(spare) <= 1), `${theme}: short bubbles fit their words, at the right edge`, got);
    check(got.left.length === 9 && near(got.left.flat()), `${theme}: in a stack, Copy and Reset to here 4px apart, 4px before each bubble but the last, on its middle`, got.left);
    check(got.below.length === 2 && near(got.below.flat()), `${theme}: the last of a stack, or one alone: Copy, then Reset to here 4px on, 4px under the bubble, at its right edge`, got.below);
    check(got.apart.length === 9 && got.apart.every((gap) => Math.abs(gap - 2) <= 0.5), `${theme}: messages sent one after another 2 apart`, got.apart);
  });

  // ---- the column beside the chat: its tabs; Files' tree and open files; Changes' list and each file's row
  await open("Conversation");
  // The column shown on a new tab.
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  const choose = async (kind) => {
    if ((await page.locator(".side-new-option").count()) === 0) await page.click('.side-tabs button[aria-label="New tab"]');
    await openByHand(page);
    await page.locator(".side-new-option", { hasText: kind }).click();
  };
  await choose("Changes");
  await page.locator(".changed-file-header").first().waitFor({ timeout: 15000 });
  await choose("Files");
  await page.locator('.file-node[data-path="src"]').click();
  await page.locator('.file-node[data-path="src/util"]').click();
  await page.locator('.file-node[data-path="src/util/start.ts"]').click();
  await page.locator(".code-editor .cm-content").waitFor({ timeout: 20000 });
  await page.locator(".code-editor .cm-content").click();
  await page.keyboard.type("// edited\n");
  await page.locator(".file-tab-unsaved").waitFor({ timeout: 5000 });
  await themes("files", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const tabs = [...document.querySelectorAll(".side-tabs .side-tab")];
      const label = q(".side-tabs .side-tab .label");
      const nodes = [...document.querySelectorAll(".file-node")];
      const node = (p) => nodes.find((el) => el.dataset.path === p);
      const tab = q(".file-tab.selected");
      return {
        tabs: [...tabs.map((t) => a.off(q(".side-tab-main > svg", t), q(".label", t))), ...tabs.map((t) => a.off(q(".side-tab-close", t), q(".label", t))), a.off(q(".side-tabs .tab-add"), label), ...[...document.querySelectorAll(".side-tabs .panel-toggles svg")].map((svg) => a.off(svg, label))],
        // The shown tab: a background, as a picked row's, no line under it.
        underline: tabs.filter((t) => t.classList.contains("selected")).map((t) => getComputedStyle(t).backgroundColor !== "rgba(0, 0, 0, 0)" && ["none", "normal"].includes(getComputedStyle(t, "::after").content)),
        tree: nodes.flatMap((el) => [...el.querySelectorAll(":scope > svg, :scope > .file-icon, .file-node-unsaved")].map((icon) => a.off(icon, q(".file-node-name", el)))),
        // A folder's files and folders with their icons under its name, its caret right after that; a row as far in on each side.
        nested: a.round(a.box(q(":scope > svg", node("src/util"))).left - a.box(q(".file-node-name", node("src"))).left),
        rowSides: a.round(a.box(q(":scope > svg", node("src"))).left - a.box(node("src")).left - (a.box(node("src")).right - a.box(q(".file-node-unsaved", node("src"))).right)),
        open: [a.off(q(".file-tab-unsaved", tab), q(".label", tab)), a.off(q(".file-tab-close", tab), q(".label", tab))],
        openLine: getComputedStyle(tab).backgroundColor !== "rgba(0, 0, 0, 0)" && ["none", "normal"].includes(getComputedStyle(tab, "::after").content),
      };
    });
    check(near(got.tabs), `${theme}: the column's tabs' icons and ×s, its + and its buttons on the tabs' words' lowercase letters' middle`, got.tabs);
    check(got.underline.length > 0 && got.underline.every(Boolean) && got.openLine, `${theme}: the shown tab and the open file's tab: a background, as a picked row's, no line under them`, { tab: got.underline, file: got.openLine });
    check(near(got.tree) && near(got.open), `${theme}: the file tree's chevrons, icons and dots, and an open file's dot and ×, on their names' lowercase letters' middle`, { tree: got.tree, open: got.open });
    check(near([got.nested, got.rowSides]), `${theme}: a folder's files with their icons under its name; a row as far in on each side`, { nested: got.nested, sides: got.rowSides });
  });
  await page.locator(".side-tabs .side-tab", { hasText: "Changes" }).locator(".side-tab-main").click();
  await page.locator(".side .review-bar").waitFor({ timeout: 10000 });
  await page.locator(".changed-file-header").first().waitFor({ timeout: 10000 });
  await themes("changes", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const bar = q(".side .review-bar");
      const pills = [...bar.querySelectorAll(".pill")];
      const header = q(".changed-file-header");
      const buttons = [...header.querySelectorAll(".row-button")];
      return {
        // Its pickers' icons on their words' lowercase letters' middle, and their words and its totals on the bar's middle.
        pills: pills.map((p) => a.off(q("svg", p), q(".pill-label", p))),
        middles: [...pills.map((p) => q(".pill-label", p)), q(".review-totals", bar)].map((el) => a.round(a.words(el).xMid - a.box(bar).mid)),
        // Its totals at its end, 8 in (the last drawn: a side with none isn't, docs/design.md, Line counts).
        end: a.round(a.box(bar).right - a.box(q(".review-totals > :last-child", bar)).right),
        header: [header.querySelector(".changed-file-name > .caret"), header.querySelector(".file-icon"), ...buttons.map((b) => q("svg", b))].map((icon) => a.off(icon, q(".changed-file-name", header))),
        // Its ⋯ (its last button) as far in from its end as from its top and bottom (docs/design.md, Hover buttons).
        headerEnd: (() => {
          const row = a.box(header), last = a.box(buttons.at(-1));
          return [a.round(row.right - last.right - (last.top - row.top)), a.round(row.bottom - last.bottom - (last.top - row.top))];
        })(),
        headerInset: a.round(a.box(header).right - a.box(buttons.at(-1)).right),
      };
    });
    check(near(got.pills) && near(got.middles) && Math.abs(got.end - 8) <= 1, `${theme}: Changes' bar: its pickers' icons on their words' middle, their words and its totals on its middle line, its totals 8 in from its end`, got);
    check(
      near(got.header) && near(got.headerEnd) && got.headerInset === 2,
      `${theme}: a changed file's chevron, icon and buttons on its name's lowercase letters' middle; its ⋯ as far in from its end as from its top and bottom, 2`,
      got,
    );
  });

  // ---- the input boxes' round buttons, drawn at 2x (and at 1x, in an app of its own, below)
  await boxButtons(app, page, "2x");

  // ---- a new chat: the project's Kanban's box (its row in the sidebar opening it; no project picker, the project's the Kanban's),
  // on a new worktree and on a worktree picked in it: all pills' icons on their words, the footer's pills on one line
  const pills = () =>
    page.evaluate(() => {
      const a = window.__align;
      const pills = [...document.querySelectorAll(".new-chat :is(.composer-actions, .composer-footer) .pill")];
      // A picker's own icon, not its chevron (hidden here).
      const icon = (p) => p.querySelector(":scope > svg:not(.pill-chevron)");
      const icons = pills.filter(icon).map((p) => a.off(icon(p), p.querySelector(".pill-label")));
      const baselines = pills.filter((p) => p.closest(".composer-footer")).map((p) => a.words(p.querySelector(".pill-label")).baseline);
      const inPill = pills.filter(icon).map((p) => a.centered(p, icon(p)));
      return { icons, inPill, baselines: baselines.map((b) => a.round(b - baselines[0])), heights: pills.map((p) => p.getBoundingClientRect().height) };
    });
  await projectRow.locator(".row-main").click();
  await page.locator(".kanban .new-chat .composer-footer .pill").nth(1).waitFor({ timeout: 10000 });
  await themes("kanban-box", async (theme) => {
    const got = await pills();
    check(got.icons.length >= 1 && near(got.icons) && near(got.inPill), `${theme}: the Kanban's box's pickers' icons on their words' lowercase letters' middle, in the pill's middle`, got);
    check(near(got.baselines) && new Set(got.heights).size === 1, `${theme}: the footer's pills share a baseline and all pills have the same height`, got);
  });
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === "work");
  await themes("kanban-box-worktree", async (theme) => {
    const got = await pills();
    check(got.icons.length >= 1 && near(got.icons) && near(got.inPill), `${theme}: on a worktree picked in it, its pickers' icons on their words' lowercase letters' middle, in the pill's middle`, got);
    check(near(got.baselines) && new Set(got.heights).size === 1, `${theme}: the footer's pills share a baseline and all pills have the same height`, got);
  });

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();

  // ---- the round buttons again, drawn at 1x, where 2x's whole device pixels can be half ones (as CI's screen is)
  const one = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", "--mock-dictation", "--force-device-scale-factor=1"], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA_1X } });
  const onePage = await one.firstWindow();
  await one.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const oneLogs = [];
  onePage.on("console", (m) => (m.type() === "error" || m.type() === "warning") && oneLogs.push(`[${m.type()}] ${m.text()}`));
  onePage.on("pageerror", (e) => oneLogs.push(`[pageerror] ${e.message}`));
  await onePage.waitForSelector(".sidebar");
  await boxButtons(one, onePage, "1x");
  check(oneLogs.length === 0, "1x: no errors or warnings in the page", oneLogs);
  await one.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
