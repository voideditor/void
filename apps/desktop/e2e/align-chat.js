// Alignment in the chat and the column beside it, to the pixel, light and dark: each icon (chevron,
// dot, chip, radio) beside words with its middle on their lowercase letters' middle; a spec's messages
// at the column's right as a chat's, what's under them at its left; a run of tool
// calls' lines under its title, a spec's message's followups under theirs; a background around what it holds, with as much room each side;
// buttons in a bar the same size, on one line. Where words sit is read from layout (a zero-size box
// on their baseline) and the font's x-height, on the device's pixels as they're drawn; within 0.5px.
// Usage: node e2e/align-chat.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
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

// ---- a repo with a worktree: commits on its branch and changes not committed; a conversation and a spec in it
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
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true, mode: "legacy" }));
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
const status = (id, s) => call("item_status", { id, status: s }, { output: "Shown to the user." });
const told = (id, text) => call("tell_user", { id, text }, { output: "Shown to the user." });
const spec = [
  { role: "user", text: "Plan the app" },
  { role: "assistant", text: "Here is a plan.", parts: [{ type: "text", text: "Here is a plan.", state: "done" }] },
  ...Array.from({ length: 10 }, (_, i) => ({ role: "user", text: `[text ${i + 1}] Item ${i + 1}` })),
  {
    role: "assistant",
    text: "",
    parts: [
      status(1, "in_progress"), call("bash", { command: "npm test" }), told(1, "Should it use **SQLite**?"), status(1, "done"),
      status(2, "in_progress"), call("ask_user_options", { id: 2, questions: [{ question: "Which database?", header: "Database", options: [{ label: "SQLite", description: "A file" }, { label: "Postgres" }] }] }, { output: "Shown to the user." }),
      status(3, "in_progress"), call("ask_user_text", { id: 3, awaiting: "Review the plan" }, { output: { shown: true } }),
      status(4, "in_progress"), call("ask_user_options", { id: 4, questions: [{ question: "Tabs or spaces?", header: "Style", options: [{ label: "Tabs" }, { label: "Spaces" }] }] }, { output: "Shown to the user." }),
    ],
  },
  { role: "user", text: "[text 4] Tabs or spaces? Tabs" },
];
thread("bbbbbbbb-0000-4000-8000-000000000002", "Spec", spec, 2, { mode: "spec" });
thread("cccccccc-0000-4000-8000-000000000003", "Asks", [{ role: "user", text: "Asks" }], 3);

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

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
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
  // Conversation is its task's own chat, its row's on the Kanban; Spec and Asks are its agents, oldest first, each a tab over
  // its chat.
  const TABS = { Conversation: "Swarm Manager", Spec: "Agent 1", Asks: "Agent 2" };
  const open = async (title) => {
    await projectRow.locator(".row-main").click();
    await page.locator('.kanban .task-row[data-title="Conversation"]').click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Conversation");
    if (TABS[title] !== "Swarm Manager") await page.locator(".main-header .main-tab", { hasText: TABS[title] }).click();
    await page.locator(".main-header .main-tab-item.selected", { hasText: TABS[title] }).waitFor();
  };

  // ---- a conversation: tool calls' lines, a run of them, a checklist, files sent, a shell block, the composer
  await open("Conversation");
  await page.locator(".messages .reply .tool-group").waitFor({ timeout: 10000 });
  await page.locator(".reply .tool-group > .tool-group-head").click();
  await page.locator(".reply .tool-group-body .tool-call-head").first().waitFor();
  await themes("conversation", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const heads = [...document.querySelectorAll(".messages .tool-call-head, .messages .tool-group-head")];
      const group = q(".messages .tool-group");
      return {
        icons: heads.map((h) => a.off(q(":scope > svg", h), q(".tool-call-title, .tool-group-title", h))),
        chevrons: heads.filter((h) => q(".tool-call-chevron", h)).map((h) => a.off(q(".tool-call-chevron", h), q(".tool-call-title, .tool-group-title", h))),
        // A run's lines' icons under its title's words; its rule under its icon's middle.
        runLines: [...group.querySelectorAll(".tool-group-body .tool-call-head > svg:first-child")].map((svg) => a.round(a.box(svg).left - a.words(q(".tool-group-title", group)).left)),
        rule: a.round(q(".tool-group-body", group).getBoundingClientRect().left + 0.5 - a.box(q(".tool-group-head > svg", group)).center),
        steps: [...document.querySelectorAll(".pinned-plan .todo-step")].map((s) => a.off(q(":scope > svg", s), q(":scope > span", s))),
        // A file sent, as its card: its icon, and its words (its name over what it is), each on the card's middle.
        sentFile: a.centered(q(".messages .file-card-open"), q(".messages .file-card-open > svg")),
        sentFileInChip: a.centered(q(".messages .file-card-open"), q(".messages .file-card-words")),
        runButton: a.off(q(".messages .run-button svg"), q(".messages .code-block code")),
      };
    });
    // The composer's text (a textarea's isn't in the page's tree): its line's baseline worked out from its box.
    const send = await page.evaluate(() => {
      const a = window.__align;
      const area = document.querySelector(".thread-composer textarea");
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
      // ↵ on the line's lowercase letters' middle; its circle as far in from the box's right as from its top and bottom.
      return { off: a.round(a.box(document.querySelector(".thread-composer .send svg")).mid - xMid), inset: [send.top - box.top, box.bottom - send.bottom, box.right - send.right] };
    });
    check(near(got.icons) && near(got.chevrons), `${theme}: tool calls' and runs' icons and chevrons on their words' lowercase letters' middle`, { icons: got.icons, chevrons: got.chevrons });
    check(near(got.runLines) && near([got.rule]), `${theme}: a run's lines' icons under its title's words, along a rule under its icon`, { runLines: got.runLines, rule: got.rule });
    check(near(got.steps), `${theme}: a checklist's icons on their steps' lowercase letters' middle`, got.steps);
    check(near([got.sentFile, got.sentFileInChip]), `${theme}: a file sent, as its card: its icon and its words (name over what it is) on the card's middle`, { icon: got.sentFile, words: got.sentFileInChip });
    check(near([got.runButton]), `${theme}: a shell block's run button on its command's lowercase letters' middle`, got.runButton);
    check(near([send.off]) && new Set(send.inset).size === 1, `${theme}: the composer's ↵ on its line's lowercase letters' middle, as far in from the box's right as from its top and bottom`, send);
  });

  // ---- questions waiting, in the sequence over the input box: each step's icon and each radio on the words beside them, in
  // the middle of their backgrounds; the radios over the words typed under them
  await open("Asks");
  const asked = { questions: [{ question: "Which store?", header: "Store", options: [{ label: "Zustand", description: "Small" }, { label: "Redux" }] }, { question: "Which router?", header: "Router", options: [{ label: "TanStack" }, { label: "React Router" }] }] };
  await page.fill(".thread-composer textarea", `/tool ask_user_options ${JSON.stringify(asked)}`);
  await page.press(".thread-composer textarea", "Enter");
  await page.locator(".asks .question-option").first().waitFor({ timeout: 15000 });
  await themes("questions", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const asks = q(".asks");
      const options = [...asks.querySelectorAll(".question-option:not(.question-option-other)")];
      const steps = [...asks.querySelectorAll(".asks-step")];
      // Something else, the last option: its radio against what's typed in it as an option's is against its label, in the
      // same columns (an input has no words to measure, so their boxes).
      const own = q(".question-option-other", asks);
      const [radio, label, ownRadio, typed] = [q(".radio", options[0]), q(".question-option-label", options[0]), q(".radio", own), q(".question-other", own)].map(a.box);
      return {
        icons: [...steps.map((s) => a.off(q("svg", s), s)), ...options.map((o) => a.off(q(".radio", o), q(".question-option-label", o)))],
        backgrounds: [...steps.map((s) => a.centered(s, q("svg", s))), a.centered(options[1], q(".radio", options[1])), a.centered(own, q(".radio", own))],
        own: [a.round(ownRadio.mid - typed.mid - (radio.mid - label.mid)), a.round(ownRadio.left - radio.left), a.round(typed.left - label.left)],
        last: asks.querySelector(".question-options > :last-child") === own,
      };
    });
    check(got.icons.length === 4 && near(got.icons), `${theme}: the sequence's steps' icons and a question's radios on their words' lowercase letters' middle`, got.icons);
    check(near(got.backgrounds), `${theme}: a step's and an option's background around what's in it`, got.backgrounds);
    check(got.last && near(got.own), `${theme}: Something else the last option, its radio and its words as an option's are, in their columns`, got);
  });
  await page.locator('.asks button:text-is("Skip")').click();

  // ---- a spec, as a chat: each message a bubble as wide as the column (an answer's no bubble: it's a followup), its state,
  // pencil and Copy under it; what's under it (its followups' line, a card of what it asks) at its left; its followups
  // opened, each line's icon on its words, under the line's words, along a rule under its icon
  await open("Spec");
  await page.locator(".messages:not([hidden]) .spec-view > .spec-item").nth(10).waitFor({ timeout: 10000 });
  for (const head of await page.locator(".messages:not([hidden]) .spec-followups > .tool-call-head").all()) await head.click();
  await themes("spec", async (theme) => {
    const got = await page.evaluate(() => {
      const a = window.__align;
      const q = (s, root = document) => root.querySelector(s);
      const column = a.box(q(".messages:not([hidden]) .messages-inner"));
      const out = { right: [], full: [], left: [], heads: [], lines: [], under: [], rules: [], marks: [], pencils: [] };
      for (const item of document.querySelectorAll(".messages:not([hidden]) .spec-view > .spec-item")) {
        for (const bubble of item.querySelectorAll(".message")) out.right.push(a.round(a.box(bubble).right - column.right));
        // As wide as the column: its bubble from the column's left. Under it, 4 down, at the column's left, its state; at its
        // right, Copy, then its pencil 4 from it (the last at the very right), their middles on one line.
        const [mark, own, pencil, copy] = [".spec-mark", ".message", ".message-edit", ".message-copy"].map((s) => q(`.spec-message > ${s}`, item));
        out.full.push(a.round(a.box(own).left - column.left));
        out.marks.push(a.round(a.box(mark).left - column.left), a.round(Math.min(a.box(mark).top, a.box(copy).top) - a.box(own).bottom - 4));
        if (pencil) out.pencils.push(a.round(a.box(pencil).left - a.box(copy).right - 4), a.round(a.box(pencil).mid - a.box(mark).mid));
        out.pencils.push(a.round(a.box(pencil ?? copy).right - a.box(own).right), a.round(a.box(copy).mid - a.box(mark).mid));
        for (const el of item.querySelectorAll(":scope > :is(.spec-followups, .asks)")) out.left.push(a.round(a.box(el).left - column.left));
        const followups = q(":scope > .spec-followups", item);
        if (!followups) continue;
        const head = q(":scope > .tool-call-head", followups);
        const title = q(".tool-call-title", head);
        out.heads.push(a.off(q(":scope > svg", head), title), a.off(q(".tool-call-chevron", head), title));
        for (const line of followups.querySelectorAll(".spec-followup")) {
          out.lines.push(a.off(q(":scope > svg", line), q(".spec-followup-body", line)));
          out.under.push(a.round(a.box(q(":scope > svg", line)).left - a.words(title).left));
        }
        out.rules.push(a.round(q(".spec-followups-list", followups).getBoundingClientRect().left + 0.5 - a.box(q(":scope > svg", head)).center));
      }
      return out;
    });
    check(got.right.length === 11 && near(got.right), `${theme}: each message a bubble out to the column's right, and nothing else (an answer's a followup)`, got.right);
    check(got.full.length === 11 && near(got.full), `${theme}: each message as wide as the column, from its left to its right`, got.full);
    check(got.left.length === 4 && near(got.left), `${theme}: what's under a message (its followups' line, a card of what it asks) at the column's left`, got.left);
    check(got.heads.length === 4 && near(got.heads), `${theme}: a followups line's icon and chevron on its words' lowercase letters' middle`, got.heads);
    check(got.lines.length === 3 && near(got.lines), `${theme}: each followup's icon on its words' lowercase letters' middle (a note, a question, an answer)`, got.lines);
    check(near(got.under) && near(got.rules), `${theme}: the followups under their line's words, along a rule under its icon`, { under: got.under, rules: got.rules });
    check(got.marks.length === 22 && near(got.marks), `${theme}: each message's state under it, 4 down, at the column's left`, got.marks);
    check(got.pencils.length >= 22 && near(got.pencils), `${theme}: each message's pencil and Copy at its right, 4 apart, their middles on its state's line`, got.pencils);
  });

  // ---- the column beside the chat: its tabs; Files' tree and open files; Changes' list and each file's row
  await open("Conversation");
  // Opened by its button, on a new tab; or, a chat with changes opening with them beside it, their tab closed, a new tab in
  // its place.
  await page.waitForTimeout(500);
  if ((await page.locator('.side .side-tab[data-side-tab="changes"]').count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
  else {
    await page.locator('.side .side-tab[data-side-tab="changes"]').hover();
    await page.locator('.side button[aria-label="Close Changes"]').click();
  }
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
        // A folder's files and folders with their chevrons under its icon; a row as far in on each side.
        nested: a.round(a.box(q(".file-node-chevron", node("src/util"))).center - a.box(q(".file-node-chevron + svg", node("src"))).center),
        rowSides: a.round(a.box(q(".file-node-chevron", node("src"))).left - a.box(node("src")).left - (a.box(node("src")).right - a.box(q(".file-node-unsaved", node("src"))).right)),
        open: [a.off(q(".file-tab-unsaved", tab), q(".label", tab)), a.off(q(".file-tab-close", tab), q(".label", tab))],
        openLine: getComputedStyle(tab).backgroundColor !== "rgba(0, 0, 0, 0)" && ["none", "normal"].includes(getComputedStyle(tab, "::after").content),
      };
    });
    check(near(got.tabs), `${theme}: the column's tabs' icons and ×s, its + and its buttons on the tabs' words' lowercase letters' middle`, got.tabs);
    check(got.underline.length > 0 && got.underline.every(Boolean) && got.openLine, `${theme}: the shown tab and the open file's tab: a background, as a picked row's, no line under them`, { tab: got.underline, file: got.openLine });
    check(near(got.tree) && near(got.open), `${theme}: the file tree's chevrons, icons and dots, and an open file's dot and ×, on their names' lowercase letters' middle`, { tree: got.tree, open: got.open });
    check(near([got.nested, got.rowSides]), `${theme}: a folder's files with their chevrons under its icon; a row as far in on each side`, { nested: got.nested, sides: got.rowSides });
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
        // Its totals at its end, 8 in.
        end: a.round(a.box(bar).right - a.box(q(".review-totals .removed", bar)).right),
        header: [header.querySelector(".changed-file-chevron"), header.querySelector(".file-icon"), ...buttons.map((b) => q("svg", b))].map((icon) => a.off(icon, q(".changed-file-name", header))),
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

  // ---- a new chat: the project's Kanban's box (its row in the sidebar opening it; no project picker, the project's the Kanban's),
  // on a new worktree and on a worktree picked in it: the pills' icons on their words, all on one line
  const pills = () =>
    page.evaluate(() => {
      const a = window.__align;
      const pills = [...document.querySelectorAll(".new-chat .composer-footer .pill")];
      // A picker's own icon, not its chevron (hidden here).
      const icon = (p) => p.querySelector(":scope > svg:not(.pill-chevron)");
      const icons = pills.filter(icon).map((p) => a.off(icon(p), p.querySelector(".pill-label")));
      const baselines = pills.map((p) => a.words(p.querySelector(".pill-label")).baseline);
      const inPill = pills.filter(icon).map((p) => a.centered(p, icon(p)));
      return { icons, inPill, baselines: baselines.map((b) => a.round(b - baselines[0])), heights: pills.map((p) => p.getBoundingClientRect().height) };
    });
  await projectRow.locator(".row-main").click();
  await page.locator(".kanban .new-chat .composer-footer .pill").nth(1).waitFor({ timeout: 10000 });
  await themes("kanban-box", async (theme) => {
    const got = await pills();
    check(got.icons.length >= 1 && near(got.icons) && near(got.inPill), `${theme}: the Kanban's box's pickers' icons on their words' lowercase letters' middle, in the pill's middle`, got);
    check(near(got.baselines) && new Set(got.heights).size === 1, `${theme}: its pills' words on one baseline, the pills one height`, got);
  });
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "work", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === "work");
  await themes("kanban-box-worktree", async (theme) => {
    const got = await pills();
    check(got.icons.length >= 1 && near(got.icons) && near(got.inPill), `${theme}: on a worktree picked in it, its pickers' icons on their words' lowercase letters' middle, in the pill's middle`, got);
    check(near(got.baselines) && new Set(got.heights).size === 1, `${theme}: the pills' words on one baseline, the pills one height`, got);
  });

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
