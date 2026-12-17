// Pull requests: a branch's in its Changes tab's picker, under Pull requests (not the sidebar or the Kanban), the PR tab (conversation, files, each drawn
// whole in the frame its tab shows, line comments kept pending and submitted as one review), the
// Merge PR over the input box (nothing in the header), Create PR on a branch's task, the side column's tabs and +, and
// the CI tab.
// A fake gh answers from fixtures and logs every call; nothing reaches GitHub.
// Usage: node e2e/prs.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const APP = path.join(__dirname, "..");
const PREFIX = process.argv[2];
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "prs");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const FEATURE = path.join(WORK, "demo-feature");
const FRESH = path.join(WORK, "demo-fresh");
const GH_DATA = path.join(WORK, "gh.json");
const GH_LOG = path.join(WORK, "gh.log");
const GH_POSTED = path.join(WORK, "gh-posted.json");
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
/** A message's attached file, by name: its text. */
const attached = (message, filename) => {
  const file = message?.parts?.find((p) => p.type === "file" && p.filename === filename);
  return file ? Buffer.from(file.url.slice(file.url.indexOf(",") + 1), "base64").toString("utf8") : null;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
// The green button's mode picked: Create PR (else it's GitHub's history's, the real gh's here).
fs.writeFileSync(path.join(DATA, "ship.json"), JSON.stringify({ mode: "pr" }));
// Its chats show as conversations (Chat), not specs.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
fs.mkdirSync(path.join(REPO, "src"));
fs.writeFileSync(path.join(REPO, "src/app.ts"), 'import { start } from "./start";\nconst port = 3000;\nstart(port);\nexport {};\n');
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// A GitHub remote that's never fetched: it only says where the repository is.
git(REPO, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(REPO, "worktree", "add", "-qb", "feature", FEATURE);
git(REPO, "worktree", "add", "-qb", "fresh", FRESH);
// Committed, so the worktrees have nothing uncommitted: CI files on feature, a change on fresh.
fs.mkdirSync(path.join(FEATURE, ".github/workflows"), { recursive: true });
fs.writeFileSync(path.join(FEATURE, ".github/workflows/ci.yml"), "name: Build and test\non: push\njobs: {}\n");
fs.writeFileSync(path.join(FEATURE, ".github/workflows/release.yaml"), "on: push\njobs: {}\n");
fs.writeFileSync(path.join(FEATURE, ".gitlab-ci.yml"), "test:\n  script: echo\n");
git(FEATURE, "add", ".");
git(FEATURE, "commit", "-qm", "ci");
fs.writeFileSync(path.join(FRESH, "notes.md"), "fresh work\n");
git(FRESH, "add", ".");
git(FRESH, "commit", "-qm", "fresh work");

// Made after the worktrees, so they count as their branches' since then; #3 is from before.
const now = new Date(Date.now() + 1000).toISOString();
const old = "2020-01-01T00:00:00Z";
const pr = (number, headRefName, state, createdAt, extra = {}) => ({
  number,
  title: { 7: "Read the port from the environment", 3: "An old one", 9: "From a fork", 5: "Other work" }[number],
  url: `https://github.com/acme/demo/pull/${number}`,
  state,
  isDraft: false,
  author: { login: "octo" },
  headRefName,
  createdAt,
  isCrossRepository: false,
  ...extra,
});
const diff7 = [
  "diff --git a/src/app.ts b/src/app.ts",
  "index 1111111..2222222 100644",
  "--- a/src/app.ts",
  "+++ b/src/app.ts",
  "@@ -1,4 +1,5 @@",
  ' import { start } from "./start";',
  "-const port = 3000;",
  "+const port = Number(process.env.PORT ?? 3000);",
  '+const host = "localhost";',
  " start(port);",
  " export {};",
  "diff --git a/README.md b/README.md",
  "new file mode 100644",
  "index 0000000..3333333",
  "--- /dev/null",
  "+++ b/README.md",
  "@@ -0,0 +1,2 @@",
  "+# Demo",
  "+Runs the app.",
  "",
].join("\n");
const view = (p, extra) => ({ ...p, body: "", baseRefName: "main", additions: 0, deletions: 0, comments: [], reviews: [], ...extra });
const list = [pr(7, "feature", "OPEN", now), pr(9, "feature", "OPEN", now, { isCrossRepository: true }), pr(5, "other", "OPEN", now), pr(3, "feature", "MERGED", old)];
fs.writeFileSync(
  GH_DATA,
  JSON.stringify({
    list,
    prs: {
      7: {
        view: view(list[0], {
          body: "Lets **PORT** set the port.\n\n- keeps 3000 as the default",
          additions: 4,
          deletions: 1,
          comments: [{ id: "IC_1", author: { login: "reviewer" }, body: "Looks good overall.", createdAt: now }],
          reviews: [
            { id: "PRR_1", author: { login: "lead" }, body: "", state: "APPROVED", submittedAt: now },
            // Only line comments: it shows by those.
            { id: "PRR_2", author: { login: "reviewer" }, body: "", state: "COMMENTED", submittedAt: now },
          ],
        }),
        diff: diff7,
        lines: [
          { id: 101, path: "src/app.ts", line: 2, side: "RIGHT", body: "Should **3000** stay the default?", created_at: now, in_reply_to_id: null, user: "reviewer" },
          { id: 102, path: "src/app.ts", line: 2, side: "RIGHT", body: "Yes, for local runs.", created_at: now, in_reply_to_id: 101, user: "octo" },
          { id: 103, path: "src/app.ts", line: null, side: "RIGHT", body: "An outdated note", created_at: old, in_reply_to_id: null, user: "reviewer" },
          { id: 104, path: "src/app.ts", line: 2, side: "LEFT", body: "Glad this went", created_at: now, in_reply_to_id: null, user: "lead" },
        ],
      },
      5: { view: view(list[2], { body: "Other work's description" }), diff: "", lines: [] },
    },
  }),
);
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const data = JSON.parse(fs.readFileSync(process.env.FAKE_GH_DATA, "utf8"));
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fail = (message) => { process.stderr.write(message + "\\n"); process.exit(1); };
const answer = (stdin) => {
  fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify({ args, cwd: process.cwd() }) + "\\n");
  const [cmd, sub] = args;
  // Signed in, so the app opens rather than its page to sign in on.
  if (cmd === "auth" && sub === "token") return process.stdout.write("gho_standin\\n");
  if (cmd === "pr" && sub === "list") return process.stdout.write(JSON.stringify(data.list));
  if (cmd === "pr" && (sub === "view" || sub === "diff")) {
    const found = data.prs[args[2]];
    if (!found) fail("GraphQL: Could not resolve to a PullRequest with the number of " + args[2] + ".");
    if (sub === "diff") return process.stdout.write(found.diff);
    return process.stdout.write(JSON.stringify(flag("--json") === "url" ? { url: found.view.url } : found.view));
  }
  if (cmd === "api") {
    const route = args.find((a) => a.startsWith("repos/"));
    if (flag("--method") === "POST") {
      fs.writeFileSync(process.env.FAKE_GH_POSTED, JSON.stringify({ route, body: JSON.parse(stdin) }));
      return process.stdout.write("{}");
    }
    const number = /pulls\\/(\\d+)\\/comments/.exec(route)[1];
    return process.stdout.write(data.prs[number].lines.map((l) => JSON.stringify(l)).join("\\n"));
  }
  fail("unknown command: " + args.join(" "));
};
if (args.includes("--input")) {
  let stdin = "";
  process.stdin.on("data", (d) => (stdin += d));
  process.stdin.on("end", () => answer(stdin));
} else answer("");
`,
  { mode: 0o755 },
);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// Signed in to Void (the stand-in account), its GitHub not linked: Merge PR needs no link (the GitHub CLI alone).
fs.writeFileSync(path.join(DATA, "fake-account.json"), JSON.stringify({ user: { id: "u-1", email: "t@example.com" }, profile: {}, devices: [] }));
const chat = {
  id: "11111111-2222-4333-8444-555555555555",
  projectId: "p-demo",
  worktreePath: FEATURE,
  worktreeLabel: "feature",
  title: "Port from env",
  createdAt: Date.now() - 60_000,
  updatedAt: Date.now() - 60_000,
  readAt: Date.now(),
  messages: [{ id: "m1", role: "user", text: "Read the port from the environment", createdAt: Date.now() - 60_000 }],
};
fs.writeFileSync(path.join(DATA, "threads", `${chat.id}.json`), JSON.stringify(chat));
// Saved chats alone: not a write's temporary file, renamed away as it's read.
const threads = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const ghCalls = () => (fs.existsSync(GH_LOG) ? fs.readFileSync(GH_LOG, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, FAKE_GH_DATA: GH_DATA, FAKE_GH_LOG: GH_LOG, FAKE_GH_POSTED: GH_POSTED },
  });
  // Links open outside the app: caught here instead, so none does.
  await app.evaluate(({ shell }) => {
    globalThis.opened = [];
    shell.openExternal = async (url) => void globalThis.opened.push(url);
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 860));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  // The app's own light or dark, not Playwright's.
  await page.emulateMedia({ colorScheme: null });
  // Its colors are light's (the app's dark till a theme's picked).
  await page.evaluate(() => window.api.setTheme("light"));
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 6000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  // The project's row in the sidebar; a task's row on its Kanban, by its name (its chat's).
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  const taskRow = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
  const showKanban = async () => {
    await projectRow.locator(".row-main").click();
    await page.locator(".kanban").waitFor();
  };
  /** A worktree with no chat of its own yet: picked in the Kanban's input box's Worktree picker, the box set to start one there. */
  const openWorktree = async (label) => {
    await showKanban();
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: label, exact: true }).click();
    await page.waitForFunction((label) => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent === label, label, { timeout: 5000 });
  };
  const bg = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
  const tooltip = async (locator) => {
    await locator.hover();
    return until(async () => (await page.locator(".tooltip").count()) > 0 && (await page.locator(".tooltip").first().innerText()));
  };
  const sideTabs = () => page.locator(".side-tabs .side-tab .label").allInnerTexts();
  /**
   * The pull request's tab `name`, clicked: each frame, what the pull request shows (its tab, and
   * what's under it: how many elements, its words), is as before or as after, nothing between.
   */
  const prTab = async (name) => {
    await page.evaluate(() => {
      const hash = (text) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 0);
      const sample = () => {
        const content = document.querySelector(".pr-tab-content[data-state=active]");
        return JSON.stringify({ tab: document.querySelector(".pr-tab[data-state=active]")?.textContent ?? null, content: content ? `${content.querySelectorAll("*").length} ${hash(content.textContent)}` : null });
      };
      window.prFrames = [];
      const tick = () => {
        if (!window.prFrames) return;
        const now = sample();
        if (window.prFrames.at(-1) !== now) window.prFrames.push(now);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await sleep(150);
    await page.locator(".pr-tab", { hasText: name }).click();
    await sleep(700);
    const frames = await page.evaluate(() => {
      const frames = window.prFrames;
      window.prFrames = null;
      return frames.map((f) => JSON.parse(f));
    });
    check(frames.length === 2 && frames[1].tab.startsWith(name) && frames[1].content !== null, `the pull request's ${name} tab: drawn whole in the frame it shows, straight from the other`, frames);
  };
  const shownSideTab = () => page.locator(".side-tabs .side-tab.selected .label").innerText();

  // ---- a branch's pull requests: in the side panel's Changes tab, its picker's Pull requests; not in the sidebar or on the Kanban
  // Each task's row is named for its chat; a worktree with none yet has no row.
  const feature = taskRow("Port from env");
  await feature.waitFor({ timeout: 10000 });
  check(
    (await page.locator('.tree .row-extra, .tree button[aria-label="Pull requests"], .kanban button[aria-label="Pull requests"]').count()) === 0,
    "the sidebar's and the Kanban's rows have no pull requests button: a branch's are in its Changes tab",
  );
  /**
   * Changes' picker of what shows, opened (Changes opened first, if it isn't: a branch with changes opens with them beside it,
   * else its column's shown and Changes opened in it): its Pull requests, each one under that heading till the menu's end.
   */
  const pastPrs = async () => {
    await sleep(300);
    if ((await page.locator(".side .review").count()) === 0) {
      if ((await page.locator(".side-tabs").count()) === 0) await page.click('.panel-toggles button[aria-label="Side panel"]');
      await page.locator(".side-tabs .side-tab", { hasText: "New tab" }).first().locator(".side-tab-main").click();
      await openByHand(page);
      await page.click('.side-new-option:has-text("Changes")');
    }
    await page.locator('.side .review-bar button[aria-label="Changes shown"]').click();
    await page.locator(".menu").waitFor();
  };
  // The menu's entries after its Pull requests heading.
  // Its pull requests' rows (each its icon), or "No pull requests": over its commits, which follow them.
  const pastRows = page.locator(".menu .menu-item:has(.pr-icon), .menu .menu-item:has-text('No pull requests')");
  const pastCount = async () => String(await page.locator(".menu .menu-item:has(.pr-icon):not([data-disabled])").count());
  await showKanban();
  await feature.click();
  const featureShown = await page
    .waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Port from env" && !document.querySelector(".new-chat"), null, { timeout: 5000 })
    .then(() => true, () => false);
  check(featureShown, "the task's row on the Kanban opens its chat");
  // Its column, hidden at first, opens on its changes (its branch has some): they're the column, as these checks have it. Its
  // board panel (shown with a task's page, at the chat's left) hidden: the chat and the column have the whole page's width.
  await page.locator('.side .side-tab[data-side-tab="changes"]').waitFor({ timeout: 10000 });
  await page.click('.panel-toggles button[aria-label="Board panel"]');
  await page.locator(".board-pane").waitFor({ state: "detached", timeout: 5000 });
  await pastPrs();
  await until(async () => (await pastRows.count()) > 0);
  const prRows = await pastRows.evaluateAll((els) =>
    els.map((el) => ({ title: el.querySelector(".label").textContent, detail: el.querySelector(".menu-value")?.textContent ?? "", icon: el.querySelector(".pr-icon")?.getAttribute("class"), color: el.querySelector(".pr-icon") && getComputedStyle(el.querySelector(".pr-icon")).color })),
  );
  check(
    prRows.length === 1 && prRows[0].title === "Read the port from the environment" && prRows[0].detail.startsWith("#7 · ") && (await pastCount()) === "1",
    "a branch's pull requests, under Pull requests in Changes' picker: its own, by title, then its number, not one from before the worktree or a fork's",
    { prRows, count: await pastCount() },
  );
  check(prRows[0]?.icon?.includes("open") && prRows[0].color === "rgb(26, 127, 55)", "its icon, before its title, green as it's open", prRows[0]);
  await shot("light-past-prs");
  await pastRows.first().click();

  // ---- clicking one opens it beside the chat (once it's read, so it shows whole)
  await until(async () => JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7"]), 3000);
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7"]) && (await shownSideTab()) === "PR 7", "beside it, after the Changes tab, a tab for the pull request, in front", await sideTabs());
  await page.locator(".pr-title").waitFor();
  check((await page.locator(".pr-title").innerText()).startsWith("Read the port from the environment") && (await page.locator(".pr-number").innerText()) === "#7", "it shows the pull request's title and number");
  check((await page.locator(".pr-state").innerText()) === "Open", "that it's open", await page.locator(".pr-state").innerText());
  check((await page.locator(".pr-branches").innerText()).includes("feature → main"), "its branches", await page.locator(".pr-branches").innerText());
  // Its link, pointed at: View on GitHub, a command that can't be read as its state (Open, beside it).
  await page.locator(".pr-github").hover();
  const githubTip = await until(async () => {
    const tips = await page.locator(".tooltip").allInnerTexts();
    return tips.length === 1 && tips[0];
  }, 3000);
  check((await page.locator(".pr-github").getAttribute("href")) === "https://github.com/acme/demo/pull/7" && githubTip === "View on GitHub", "and links to it on GitHub, its tooltip View on GitHub", githubTip);
  await page.locator(".pr-title").hover();
  const files = await page.locator(".pr-files .changed-file-toggle").evaluateAll((els) => els.map((el) => [el.querySelector(".changed-file-name").textContent, el.querySelector(".changed-file-folder")?.textContent ?? ""]));
  check(JSON.stringify(files) === JSON.stringify([["app.ts", "src"], ["README.md", ""]]), "Files changed shows first, file by file: each one's name, then its folder", files);
  check((await page.locator(".pr-tab", { hasText: "Files changed" }).innerText()).includes("2"), "with their count on its tab");

  // Line comments go under their lines: the reply in its thread, the old line's on the removed line, outdated ones under the file.
  const rowOf = (text) => page.locator(".pr-files tr.diff-line", { hasText: text });
  const widgetAfter = (text) =>
    rowOf(text).evaluate((tr) => {
      const next = tr.nextElementSibling;
      return next?.classList.contains("diff-widget") ? next.innerText : null;
    });
  const under2 = await widgetAfter("Number(process.env.PORT");
  check(!!under2 && under2.includes("Should 3000 stay the default?") && under2.includes("Yes, for local runs."), "a comment and its reply go under their line, in one thread", under2);
  const underRemoved = await widgetAfter("const port = 3000;");
  check(!!underRemoved && underRemoved.includes("Glad this went"), "a comment on a removed line goes under it", underRemoved);
  check((await page.locator(".pr-outdated").innerText()).includes("An outdated note"), "one whose line is gone is listed as outdated");
  await shot("light-pr-files");

  await prTab("Conversation");
  const conversation = await page.locator(".pr-conversation").innerText();
  check(conversation.includes("Lets PORT set the port.") && conversation.includes("keeps 3000 as the default"), "Conversation shows its description, in Markdown", conversation);
  check(conversation.includes("Looks good overall.") && conversation.includes("approved these changes"), "then its comments and reviews", conversation);
  check(!conversation.includes("reviewed\n"), "but not a review that only commented on lines", conversation);
  await shot("light-pr-conversation");
  await prTab("Files changed");

  // ---- Merge PR over the input box: the branch has an open pull request (nothing in the header for it)
  const mergePr = page.locator(".composer-suggestion .ship-button-main", { hasText: "Merge PR" });
  await mergePr.waitFor();
  check(
    (await mergePr.innerText()).trim() === "Merge PR" && (await mergePr.locator("svg.lucide-git-merge").count()) === 1 && (await page.locator(".main-header .ship-button").count()) === 0,
    "over its input box, Merge PR, its merge icon; nothing in its header",
    await mergePr.innerText(),
  );
  /**
   * What the task's row on the Kanban shows it needs next, once it's `kind`: from the Kanban; then the task again, its pull
   * request's files shown beside it as they were.
   */
  /** The task's row on the board: See history, the open pull request's icon (the next step's the pill's, in the task). */
  const rowAction = async () => {
    await showKanban();
    await feature.locator(".row-pr").waitFor({ timeout: 10000 }).catch(() => {});
    const got = await feature.locator(".row-pr").evaluate((b) => `${b.querySelector(".label")?.textContent} ${b.querySelector(".pr-icon")?.classList.contains("open") ? "open" : "?"}`).catch(() => null);
    await feature.click();
    await page.locator(".pr-title").waitFor({ timeout: 10000 });
    if ((await page.locator(".pr-tab[data-state=active]", { hasText: "Files changed" }).count()) === 0) await page.locator(".pr-tab", { hasText: "Files changed" }).click();
    await page.locator(".pr-files tr.diff-line").first().waitFor({ timeout: 10000 });
    return got;
  };
  let next = await rowAction();
  check(
    next === "See history open",
    "the task's row on the board shows its history: See history, the open pull request's icon",
    next,
  );

  // ---- a line pointed at anywhere along it: a + at its gutter's end (docs/design.md, Add a comment), in a lane of its own
  // (clear of its number and its code), on no other line; clicked, a comment box under the line
  const host = 'const host = "localhost"';
  await rowOf(host).locator("td.diff-code").hover({ position: { x: 200, y: 9 } });
  const plus = await rowOf(host).evaluate((tr) => {
    const cell = tr.querySelectorAll("td.diff-gutter")[1];
    const style = getComputedStyle(cell, "::before");
    const box = cell.getBoundingClientRect();
    const textOf = (el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const left = box.right - parseFloat(style.right) - parseFloat(style.width);
    const others = [...document.querySelectorAll(".pr-files tr.diff-line")].filter((row) => row !== tr && getComputedStyle(row.querySelectorAll("td.diff-gutter")[1], "::before").content !== "none").length;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    const probe = Object.assign(document.createElement("i"), { style: `color: ${accent}` });
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return {
      shown: style.content !== "none",
      size: [style.width, style.height],
      accent: style.backgroundColor === color,
      corner: style.borderRadius,
      clear: Math.round(left - textOf(cell).right) >= 4 && Math.round(textOf(tr.querySelector("td.diff-code")).left - (left + parseFloat(style.width))) >= 4,
      within: parseFloat(style.top) >= 0 && parseFloat(style.top) + parseFloat(style.height) <= box.height,
      cursor: getComputedStyle(cell).cursor,
      others,
      at: { x: Math.round(left + parseFloat(style.width) / 2), y: Math.round(box.top + parseFloat(style.top) + parseFloat(style.height) / 2) },
    };
  });
  check(
    plus.shown && same(plus.size, ["16px", "16px"]) && plus.accent && plus.corner === "4px" && plus.clear && plus.within && plus.cursor === "pointer" && plus.others === 0,
    "a line pointed at shows a + at its gutter's end (16 square, the accent, 4's corners), clear of its number and its code, on it alone; its numbers show the pointing hand",
    plus,
  );
  await page.mouse.move(plus.at.x, plus.at.y);
  await page.mouse.click(plus.at.x, plus.at.y);
  await page.locator(".pr-comment-editor textarea").waitFor();
  check((await widgetAfter(host))?.includes("Add comment"), "clicking the + opens a comment box under its line");

  // ---- a comment on a line stays pending, as the files' review bar then says
  // As tall as its text, three lines at least, however wide the column beside the chat is made.
  {
    const tallness = () =>
      page.evaluate(() => {
        const el = document.querySelector(".pr-comment-editor textarea");
        return { has: Math.round(el.getBoundingClientRect().height), hidden: el.scrollHeight - el.clientHeight, width: Math.round(el.getBoundingClientRect().width) };
      });
    const empty = await tallness();
    await page.fill(".pr-comment-editor textarea", "Should this read the host from the environment, so the same build runs on every machine? ".repeat(4));
    await sleep(100);
    const typed = await tallness();
    const handle = await page.locator(".main-split > .split-handle").boundingBox();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + 220, handle.y + 200, { steps: 10 });
    await page.mouse.up();
    await sleep(250);
    const narrower = await tallness();
    check(
      empty.has >= 64 && empty.hidden <= 1 && typed.has > empty.has && typed.hidden <= 1 && narrower.width < typed.width && narrower.has > typed.has && narrower.hidden <= 1,
      "a comment box is as tall as its text (three lines at least), and taller once the column's made narrower",
      { empty, typed, narrower },
    );
  }
  await page.fill(".pr-comment-editor textarea", "Maybe read **HOST** too?");
  await page.click('.pr-comment-editor button:has-text("Add comment")');
  await page.locator(".pr-comment.pending").waitFor();
  const pendingText = await widgetAfter('const host = "localhost"');
  check(pendingText?.includes("Pending") && pendingText.includes("Maybe read HOST too?") && !pendingText.includes("Add comment"), "the comment shows under its line, pending", pendingText);
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, "pending-reviews.json"), "utf8"))["https://github.com/acme/demo/pull/7"];
  check(saved?.length === 1 && saved[0].path === "src/app.ts" && saved[0].line === 3 && saved[0].side === "RIGHT", "it's kept on this computer, on line 3 of the new file", saved);
  check(!ghCalls().some((c) => c.args.includes("POST")), "and nothing is posted yet");
  check((await page.locator(".pr-review-bar").innerText()).includes("1 pending comment"), "the files say one comment is pending, with Submit review");
  const reviewBarFill = await page.locator(".pr-review-bar").evaluate((el) => getComputedStyle(el).backgroundColor);
  check(reviewBarFill === "rgba(0, 0, 0, 0)", "its bar on the page, as the Changes pane's is, no gray strip of its own", reviewBarFill);
  await shot("light-pr-pending");

  // A comment on a removed line is on its old side.
  await rowOf("const port = 3000;").locator("td.diff-gutter").first().click();
  await page.fill(".pr-comment-editor textarea", "Was 3000 used elsewhere?");
  await page.keyboard.press("Meta+Enter");
  await until(async () => (await page.locator(".pr-comment.pending").count()) === 2);
  const both = JSON.parse(fs.readFileSync(path.join(DATA, "pending-reviews.json"), "utf8"))["https://github.com/acme/demo/pull/7"];
  check(both?.length === 2 && both[1].line === 2 && both[1].side === "LEFT", "⌘↩ adds one too; on a removed line, it's on the old side", both);
  check((await page.locator(".pr-review-bar").innerText()).includes("2 pending comments"), "the files count both", await page.locator(".pr-review-bar").innerText());

  // Deleting one, then cancelling a new one, leaves the other.
  await page.locator(".pr-comment.pending", { hasText: "Was 3000 used elsewhere?" }).locator('button[aria-label="Delete comment"]').click();
  await until(async () => (await page.locator(".pr-comment.pending").count()) === 1);
  await rowOf("start(port);").locator("td.diff-gutter").nth(1).click();
  await page.locator(".pr-comment-editor").waitFor();
  await page.keyboard.press("Escape");
  await until(async () => (await page.locator(".pr-comment-editor").count()) === 0);
  check((await page.locator(".pr-comment.pending").count()) === 1 && (await page.locator(".pr-review-bar").innerText()).includes("1 pending comment"), "deleting one and cancelling another leaves one pending", await page.locator(".pr-review-bar").innerText());
  next = await rowAction();
  check(
    next === "See history open",
    "and still does, its review's comments pending in the task",
    next,
  );
  check((await page.locator(".pr-comment.pending").count()) === 1 && (await page.locator(".pr-review-bar").innerText()).includes("1 pending comment"), "back on the task, its comment's still pending", await page.locator(".pr-review-bar").innerText());

  // ---- submitting (the files' Submit review) posts them as one review; Merge PR's still over the input box
  const viewed = () => ghCalls().filter((c) => c.args[0] === "pr" && c.args[1] === "view").length;
  const viewedBefore = viewed();
  await page.locator(".pr-review-bar").getByRole("button", { name: "Submit review" }).click();
  await until(async () => fs.existsSync(GH_POSTED));
  const posted = fs.existsSync(GH_POSTED) ? JSON.parse(fs.readFileSync(GH_POSTED, "utf8")) : null;
  check(
    posted?.route === "repos/acme/demo/pulls/7/reviews" &&
      posted.body.event === "COMMENT" &&
      JSON.stringify(posted.body.comments) === JSON.stringify([{ path: "src/app.ts", line: 3, side: "RIGHT", body: "Maybe read **HOST** too?" }]),
    "Submit review posts the pending comments as one review that comments",
    posted,
  );
  check((await mergePr.count()) === 1, "Merge PR still over the input box", await mergePr.count());
  // Cleared once GitHub's answered (a moment after the review's posted).
  const cleared = await until(async () => (await page.locator(".pr-comment.pending").count()) === 0 && !fs.readFileSync(path.join(DATA, "pending-reviews.json"), "utf8").includes("HOST"), 5000);
  check(!!cleared, "and nothing's pending any more");
  await until(() => viewed() > viewedBefore);
  check(viewed() > viewedBefore, "the pull request is fetched again, to show the review", { viewedBefore, viewed: viewed() });

  // ---- Merge PR, the GitHub CLI signed in and the Void account's GitHub not linked: a pull request merged here needs the CLI
  // alone, so nothing's asked (no Void link, no setup); it's sent at once
  const dialog = page.getByRole("alertdialog");
  await mergePr.click();
  await sleep(500);
  check((await dialog.count()) === 0, "Merge PR, the GitHub CLI signed in: nothing asked first (no Void link needed)", await dialog.count());

  // ---- Merge PR asks the worktree's agent in the shown chat, a message of its own (a conversation stays one: chat mode has no spec)
  await page.locator(".messages:not([hidden]) .message", { hasText: "Merge PR #7" }).waitFor({ timeout: 5000 });
  const sent = threads().find((t) => t.id === chat.id)?.messages.filter((m) => m.role === "user").at(-1);
  // A chat's message is saved numbered: "[text 3] " before it.
  const said = (message) => message?.text.replace(/^\[text \d+\] /, "");
  check(sent?.role === "user" && said(sent) === "Merge PR #7" && (threads().find((t) => t.id === chat.id)?.mode ?? "legacy") === "legacy", "Merge PR sends the agent a message in the shown chat, which shows; the chat stays a conversation", sent);
  check(attached(sent, "merge-pr.md") === "Push any commits GitHub doesn't have yet with git, then merge the pull request with gh.\n", "with the Merge PR skill as a file", sent?.parts);
  const skillCard = page.locator('.messages:not([hidden]) .message-attachments .file-card[data-name="merge-pr.md"]').last();
  await skillCard.waitFor({ timeout: 5000 }).catch(() => {});
  const skillWords = (await skillCard.count()) === 1 ? (await skillCard.innerText()).trim() : null;
  check(
    sent?.parts?.find((p) => p.filename === "merge-pr.md")?.from === "Settings › Skills" && skillWords === "merge-pr.md\nSettings › Skills",
    "its card says where the skill came from: Settings › Skills (no MD)",
    { skillWords, parts: sent?.parts?.map((p) => ({ ...p, url: p.url?.slice(0, 30) })) },
  );
  await shot("merge-pr-skill");
  const replied = await until(() => threads().find((t) => t.id === chat.id)?.messages.at(-1)?.text?.includes("(mock) got:"), 10000);
  check(!!replied, "and its reply comes");

  // ---- the side column's tabs: + offers each kind in the middle; one that opens once goes to its tab
  await page.click('.side-tabs button[aria-label="New tab"]');
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "New tab"]) && (await shownSideTab()) === "New tab", "+ opens a new tab at the end, and shows it", await sideTabs());
  await openByHand(page);
  const options = await page.locator(".side-new-option .label").allInnerTexts();
  check(JSON.stringify(options) === JSON.stringify(["Side Chat", "Background", "Changes", "Files", "Terminal", "Browser", "PR", "CI"]), "offering, all at once, a side chat and Background, then changes and files, the terminal and the browser, a PR review and CI Overview (no Board: that's the board panel's)", options);
  const center = await page.evaluate(() => {
    const body = document.querySelector(".side-body").getBoundingClientRect();
    const groups = [...document.querySelectorAll(".side-new > .side-new-group")].map((g) => g.getBoundingClientRect());
    const first = document.querySelector(".side-new-option").getBoundingClientRect();
    const [top, bottom] = [groups[0].top, groups.at(-1).bottom];
    return { dx: Math.round((first.left + first.right) / 2 - (body.left + body.right) / 2), dy: Math.round((top + bottom) / 2 - (body.top + body.bottom) / 2), gaps: groups.slice(1).map((g, i) => Math.round(g.top - groups[i].bottom)) };
  });
  check(Math.abs(center.dx) <= 2 && Math.abs(center.dy) <= 2 && center.gaps.length === 3 && center.gaps.every((g) => g === 12), "all its choices in the middle of the column, nothing folded, their groups 12 apart", center);
  check((await page.locator('.side-tabs button[aria-label="New tab"]').count()) === 1, "+ stays while the new tab is shown");
  await page.click('.side-tabs button[aria-label="New tab"]');
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "New tab", "New tab"]) && (await page.locator(".side-new").count()) === 1, "and adds another new tab, at the end", await sideTabs());
  const second = page.locator(".side-tabs .side-tab").last();
  await second.hover();
  await second.locator(".side-tab-close").click();
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "New tab"]) && (await shownSideTab()) === "New tab", "closing it shows the one before", await sideTabs());
  await shot("light-new-tab");
  await openByHand(page);
  await page.click('.side-new-option:has-text("CI")');
  // It shows once what it shows is read, drawn whole.
  await until(async () => (await shownSideTab()) === "CI");
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "CI"]) && (await shownSideTab()) === "CI", "choosing CI makes the new tab CI, in its place", await sideTabs());

  // ---- CI: the worktree's CI files, in the middle, linked to their runs
  await page.locator(".ci-item").first().waitFor();
  const ci = await page.locator(".ci-item").evaluateAll((els) =>
    els.map((el) => ({ text: el.innerText.replace(/\s+/g, " ").trim(), href: el.getAttribute("href") })),
  );
  check(
    JSON.stringify(ci) ===
      JSON.stringify([
        { text: "Build and test GitHub Actions · .github/workflows/ci.yml", href: "https://github.com/acme/demo/actions/workflows/ci.yml?query=branch%3Afeature" },
        { text: "release.yaml GitHub Actions · .github/workflows/release.yaml", href: "https://github.com/acme/demo/actions/workflows/release.yaml?query=branch%3Afeature" },
        { text: ".gitlab-ci.yml GitLab CI · .gitlab-ci.yml", href: null },
      ]),
    "it lists each CI file: a workflow by its name (or its file's), with a link to its runs on this branch; GitLab's has none, the repository being on GitHub",
    ci,
  );
  const ciPlace = await page.evaluate(() => {
    const body = document.querySelector(".side-body").getBoundingClientRect();
    const list = document.querySelector(".ci-list").getBoundingClientRect();
    return { left: Math.round(list.left - body.left), top: Math.round(list.top - body.top), right: Math.round(body.right - list.right) };
  });
  check(ciPlace.left === 6 && ciPlace.top === 6 && ciPlace.right === 6, "a list at the top of the tab, as wide as it, 6 in from its edges", ciPlace);
  // As every web link in the app: clicked, beside the chat (a browser tab); ⌘-clicked, in the system's browser.
  await page.locator(".ci-item").first().click({ modifiers: ["Meta"] });
  const opened = await until(() => app.evaluate(() => globalThis.opened.slice()), 3000);
  check(JSON.stringify(opened) === JSON.stringify(["https://github.com/acme/demo/actions/workflows/ci.yml?query=branch%3Afeature"]), "⌘-clicking one opens its runs in the system's browser", opened);
  await shot("light-ci");

  await page.click('.side-tabs button[aria-label="New tab"]');
  await openByHand(page);
  await page.click('.side-new-option:has-text("CI")');
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "CI"]) && (await shownSideTab()) === "CI", "choosing a kind that's open goes to its tab, and the new tab goes", await sideTabs());
  await page.locator(".side-tabs .side-tab", { hasText: "Changes" }).locator(".side-tab-main").click();
  await until(async () => (await shownSideTab()) === "Changes");
  check(
    JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "CI"]) && (await shownSideTab()) === "Changes" && (await page.locator('.side-body .review-bar button[aria-label="Changes shown"] .pill-label').innerText()) === "All changes",
    "clicking a tab shows it: Changes again, all the worktree's changes shown",
    await sideTabs(),
  );
  // Changes' lines take no comment: pointed at, no + (Add a comment).
  const changedLine = page.locator(".side .review .changes tr.diff-line").first();
  await changedLine.locator("td.diff-code").hover();
  check(
    (await changedLine.evaluate((tr) => getComputedStyle(tr.querySelectorAll("td.diff-gutter")[1], "::before").content)) === "none",
    "a line in Changes, pointed at, has no + (its lines take no comments)",
  );
  const headerButtons = await page.locator(".panel-toggles button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  check(JSON.stringify(headerButtons) === '["Board panel","Side panel"]', "the header has the panels' buttons only, the board panel's and the side panel's: no Terminal, Changes or Browser", headerButtons);
  // The side panel's (the board panel's is at the row's left: e2e/board-panel.js).
  const togglesBox = () => page.locator(".panel-toggles:not(.start)").evaluate((el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; });
  // The bar under the title bar: from the title bar's bottom to the chat's header's.
  const bar = await page.evaluate(() => ({ top: Math.round(document.querySelector(".page-title").getBoundingClientRect().bottom), bottom: Math.round(document.querySelector(".main-header").getBoundingClientRect().bottom) }));
  const inBar = (box) => box.y >= bar.top && box.y + box.h <= bar.bottom;
  const withColumn = await togglesBox();
  check((await page.locator(".side-tabs .panel-toggles").count()) === 1 && inBar(withColumn), "the header's buttons stay at the right of the column's tabs, in the bar under the title bar", { withColumn, bar });
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await until(async () => (await page.locator(".side").count()) === 0);
  check((await page.locator(".side").count()) === 0, "the side panel button hides the column");
  const withoutColumn = await togglesBox();
  check(
    (await page.locator(".main-header .panel-toggles:not(.start)").count()) === 1 && inBar(withoutColumn),
    "with the column hidden, the button's in the chat's header, in that bar too",
    { withColumn, withoutColumn, bar },
  );
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Changes", "PR 7", "CI"]) && (await shownSideTab()) === "Changes", "and shows it again with its tabs", await sideTabs());

  // ---- PR from +: by number, or from the project's newest
  await page.click('.side-tabs button[aria-label="New tab"]');
  await openByHand(page);
  await page.click('.side-new-option:has-text("PR")');
  // It shows once its list is read (a moment more, the app's list forgotten as a reply ends), drawn whole.
  await until(async () => (await shownSideTab()) === "PR");
  check((await shownSideTab()) === "PR", "PR opens a tab to choose one in");
  await page.locator(".pr-list-item").first().waitFor();
  const listed = await page.locator(".pr-list-item").allInnerTexts();
  check(listed.length === 3 && listed[0].includes("Read the port") && !listed.some((t) => t.includes("From a fork")), "it lists the project's newest pull requests, not forks'", listed);
  await page.fill(".pr-choose-input", "nope");
  await page.press(".pr-choose-input", "Enter");
  // Said in a popup (docs/design.md, Error popup): what failed, and why.
  const notOne = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t open that pull request" }) });
  await notOne.waitFor({ timeout: 5000 }).catch(() => {});
  const why = await notOne.locator(".error-popup-message").innerText({ timeout: 1000 }).catch(() => null);
  check(why === "That isn’t a pull request: give its number or its URL.", "something that isn't one says so, in a popup", why);
  await page.fill(".pr-choose-input", "#5");
  await page.press(".pr-choose-input", "Enter");
  await page.locator(".pr-title", { hasText: "Other work" }).waitFor();
  check((await shownSideTab()) === "PR 5", "a number opens that pull request, its tab named for it", await shownSideTab());
  check(ghCalls().some((c) => c.args.join(" ") === "pr view 5 --json url" && fs.realpathSync(c.cwd) === fs.realpathSync(REPO)), "found by number in the project's repository");
  check((await page.locator(".pr-files .empty, .pr-files .changed-file").count()) === 0 && (await page.locator(".pr-tab", { hasText: "Files changed" }).innerText()).includes("0"), "with no files for an empty diff");
  // A tab's × shows while it's hovered.
  const closeTab = async (label) => {
    const tab = page.locator(".side-tabs .side-tab", { hasText: label });
    await tab.hover();
    await tab.locator(".side-tab-close").click();
  };
  for (const label of ["PR 5", "PR 7", "CI", "Changes"]) await closeTab(label);
  await until(async () => JSON.stringify(await sideTabs()) === '["New tab"]');
  check(JSON.stringify(await sideTabs()) === '["New tab"]' && (await page.locator(".side").count()) === 1, "closing every tab leaves the column open, on a new tab", await sideTabs());
  check((await page.locator('.side button[aria-label="Close New tab"]').count()) === 1, "which has an ×");
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ state: "detached" });
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side").waitFor();
  check(JSON.stringify(await sideTabs()) === '["New tab"]', "the side panel button hides it, and brings it back on its new tab", await sideTabs());

  // ---- Settings › Skills: each of the app's skills, as built in, to change
  await page.locator(".sidebar .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav-item", { hasText: "Skills" }).click();
  await page.locator(".skill").first().waitFor();
  const skillNames = await until(async () => {
    const names = await page.locator(".skill-name").allInnerTexts();
    return names.length === 6 && names;
  }, 5000);
  check(
    JSON.stringify(skillNames) === JSON.stringify(["Push", "Create PR", "Merge PR", "Merge branches", "Check for overlap", "System prompt"]),
    "Settings has Skills: Push, Create PR, Merge PR, Merge branches, Check for overlap; then the System prompt, to read",
    await page.locator(".skill-name").allInnerTexts(),
  );
  const createSkill = page.locator('.skill[data-skill="create-pr"]');
  // Each its name at first: opened, its box.
  await createSkill.locator(".skill-trigger").click();
  check(
    (await createSkill.locator(".skill-editor").inputValue()) === "Push this branch with git, then open a pull request for it with gh into the branch the message names (--base; none named, the repository's default), with a title and description that sum up its changes.\n" &&
      (await createSkill.locator("button", { hasText: "Reset" }).count()) === 0,
    "each as built in, with no Reset",
  );
  await shot("light-skills");
  await createSkill.locator(".skill-editor").fill("Open a draft pull request for this branch with gh.");
  // Out of the box: it's saved.
  await createSkill.locator(".skill-about").click();
  const skillFile = path.join(DATA, "skills", "create-pr.md");
  await until(() => fs.existsSync(skillFile));
  check(fs.existsSync(skillFile) && fs.readFileSync(skillFile, "utf8") === "Open a draft pull request for this branch with gh.\n", "a changed one is kept as a Markdown file", fs.existsSync(skillFile) && fs.readFileSync(skillFile, "utf8"));
  await until(async () => (await createSkill.locator("button", { hasText: "Reset" }).count()) === 1, 3000);
  check((await createSkill.locator("button", { hasText: "Reset" }).count()) === 1, "with a Reset");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // ---- Create PR: a branch with work of its own, nothing uncommitted and no pull request; its task made from the Kanban's
  // box (picked there), then Create PR over its input box, its icon before its words
  await openWorktree("fresh");
  await page.fill(".kanban .composer textarea", "Look over the fresh work");
  await page.press(".kanban .composer textarea", "Enter");
  const createPr = page.locator(".composer-suggestion .ship-button");
  await createPr.waitFor({ timeout: 10000 });
  // Its agent's reply over (while it works, the button's its quiet tag), it pops up, its next step yours.
  await until(async () => (await createPr.locator(".ship-button-main").innerText()).trim() === "Create PR", 20000);
  check((await createPr.locator(".ship-button-main").innerText()).trim() === "Create PR" && (await createPr.locator(".ship-button-main svg.lucide-git-pull-request-arrow").count()) === 1, "over its task's input box: Create PR, the pull request's icon before it", await createPr.innerText());
  await shot("light-create-pr");
  await createPr.locator(".ship-button-main").click();
  const created = await until(() => threads().find((t) => t.worktreePath === FRESH && t.messages.some((m) => m.role === "user" && said(m) === "Create a PR into main")));
  const askedToMake = created?.messages.filter((m) => m.role === "user").at(-1);
  check(said(askedToMake) === "Create a PR into main", "Create PR asks the branch's agent, in its chat (a task with no agents' branches: nothing to merge in first)", askedToMake);
  check(attached(askedToMake, "create-pr.md") === "Open a draft pull request for this branch with gh.\n", "with the Create PR skill as a file, as changed in Settings", askedToMake?.parts);
  await page.locator(".message", { hasText: "Create a PR into main" }).waitFor();
  check((await page.locator(".kanban").count()) === 0 && (await page.locator(".page-title .bar-title").textContent()) === created?.title, "and it shows, the worktree's task's page", await page.locator(".page-title .bar-title").textContent());
  // Its branch has no pull request yet: Changes' picker says so, under Pull requests.
  await pastPrs();
  await until(async () => (await pastRows.count()) === 1);
  const none = { rows: await pastRows.allInnerTexts(), line: await pastRows.first().evaluate((el) => ({ role: el.getAttribute("role"), disabled: el.hasAttribute("data-disabled"), empty: el.classList.contains("empty"), opacity: getComputedStyle(el).opacity })) };
  check(same(none.rows, ["No pull requests"]) && same(none.line, { role: null, disabled: false, empty: true, opacity: "1" }) && (await pastCount()) === "0", "a branch without pull requests: Changes' picker says so under Pull requests, in an entry's place but no entry (Empty: not disabled, not faded)", none);
  await page.keyboard.press("Escape");

  // Reset in Settings: the built-in one again.
  await page.locator(".sidebar .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav-item", { hasText: "Skills" }).click();
  await createSkill.locator("button", { hasText: "Reset" }).click();
  await until(async () => !fs.existsSync(skillFile) && (await createSkill.locator("button", { hasText: "Reset" }).count()) === 0, 3000);
  await createSkill.locator(".skill-trigger").click();
  check(
    !fs.existsSync(skillFile) && (await createSkill.locator(".skill-editor").inputValue()).startsWith("Push this branch") && (await createSkill.locator("button", { hasText: "Reset" }).count()) === 0,
    "Reset puts the built-in one back",
  );
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // Lines not committed: Create PR stays (they're changes it would take in), over the input box.
  fs.writeFileSync(path.join(FRESH, "notes.md"), "fresh work, changed\n");
  await sleep(1500);
  check((await page.locator(".composer-suggestion .ship-button").count()) === 1 && (await page.locator(".main-header .ship-button").count()) === 0, "with lines not committed, Create PR stays over the input box");

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
