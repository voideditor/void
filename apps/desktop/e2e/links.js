// Files a reply mentions, as links: a `path:line` or a Markdown link to a file in the chat's worktree
// (or an absolute path) opens in a tab beside the chat at that line; hovering says where; right-
// clicking shows it in Finder or copies its path. And + adds the side column's new tab at the end.
// Usage: node e2e/links.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "links");
// The app's own home: what it makes in one (new worktrees, in .void/worktrees) stays out of the real one.
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const FEATURE = path.join(WORK, "demo-feature");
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

fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(HOME, { recursive: true });
for (const dir of [DATA, path.join(DATA, "threads"), REPO, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
// Opening a file in an app is noted, not done: macOS's open, first on PATH.
const OPENED = path.join(WORK, "opened.txt");
fs.writeFileSync(path.join(BIN, "open"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(OPENED)}\n`, { mode: 0o755 });
const opened = () => (fs.existsSync(OPENED) ? fs.readFileSync(OPENED, "utf8").split("\n").filter(Boolean) : []);
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
const lines = Array.from({ length: 300 }, (_, i) => (i + 1 === 250 ? "export const port = Number(process.env.PORT ?? 3000); // the line to find" : `export const line${i + 1} = ${i + 1};`));
lines[9] = `export const long = "${"a long line that wraps ".repeat(12)}";`;
fs.mkdirSync(path.join(REPO, "src"));
fs.writeFileSync(path.join(REPO, "src/app.ts"), `${lines.join("\n")}\n`);
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n\nSet PORT to change the port. The [guide](docs/guide.md#guide) says more.\n\n");
fs.mkdirSync(path.join(REPO, "docs"));
fs.writeFileSync(path.join(REPO, "docs/guide.md"), "# Guide\n\nOne.\nTwo.\nThree.\n\n[The port](../src/app.ts#L250), [the end](#the-end)\n\n" + "More.\n\n".repeat(80) + "## The end\n");
fs.mkdirSync(path.join(REPO, "assets"));
fs.writeFileSync(path.join(REPO, "assets/logo.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
// Its bytes again, under a name no app opens as a picture: a binary file the Files tab shows.
fs.copyFileSync(path.join(REPO, "assets/logo.png"), path.join(REPO, "assets/logo.bin"));
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "feature", FEATURE);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const REPLY = [
  "The port is read in `src/app.ts:250`, and the [readme](README.md) says how to set it.",
  "",
  `The guide has more: \`${FEATURE}/docs/guide.md#L3\`. The logo is \`assets/logo.png\`, its bytes \`assets/logo.bin\`.`,
  "",
  "Not files: `missing/file.ts`, `npm test`, `true`, and [the site](https://example.com). A note: [its line](https://github.com/acme/demo/pull/7#discussion_r101), [in its files](https://github.com/acme/demo/pull/7/files#r101).",
  "",
  "On another computer: `/net/void-e2e-host/share/a.txt`, `//void-e2e-host/share/a.txt`, `\\\\void-e2e-host\\share\\a.txt`, [its share](//void-e2e-host/share/b.txt) and ![a diagram](//void-e2e-host/share/c.png).",
  "",
  "```ts",
  'const file = "src/app.ts";',
  "```",
  "",
  "```html",
  '<img src="assets/logo.png"></div>',
  "```",
].join("\n");
const at = Date.now() - 10 * 60_000;
const A = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  projectId: "p-demo",
  worktreePath: FEATURE,
  worktreeLabel: "feature",
  title: "Where is the port",
  createdAt: at,
  updatedAt: at,
  readAt: at,
  model: "claude-sonnet-5-5",
  messages: [
    { id: "m-1", role: "user", text: "Where is the port read?", createdAt: at },
    { id: "m-2", role: "assistant", text: REPLY, createdAt: at, parts: [{ type: "text", text: REPLY }] },
  ],
};
fs.writeFileSync(path.join(DATA, "threads", `${A.id}.json`), JSON.stringify(A));
const saved = (t) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${t.id}.json`), "utf8"));

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  // Showing a file in Finder is noted, not done.
  await app.evaluate(({ ipcMain }) => {
    globalThis.revealed = [];
    ipcMain.removeHandler("files:reveal");
    ipcMain.handle("files:reveal", (_event, file) => void globalThis.revealed.push(file));
  });
  // A look at a path on another computer (as the app has them: /net/<host> here, \\host\share on Windows) is noted, and
  // fails as if nothing were there: never made.
  await app.evaluate(({ app }) => {
    const { isRemote } = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js")("./agent/context");
    const io = process.getBuiltinModule("node:fs/promises");
    globalThis.remoteLooks = [];
    for (const name of ["access", "lstat", "open", "readFile", "readlink", "realpath", "stat"]) {
      const look = io[name];
      io[name] = (file, ...rest) => {
        if (!(typeof file === "string" && isRemote(file))) return look(file, ...rest);
        globalThis.remoteLooks.push(`${name} ${file}`);
        return Promise.reject(Object.assign(new Error(`ENOENT: ${file}`), { code: "ENOENT" }));
      };
    }
  });
  const page = await app.firstWindow();
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // What's copied is noted, not put on the clipboard.
  await page.evaluate(() => {
    window.copied = [];
    navigator.clipboard.writeText = async (text) => void window.copied.push(text);
  });
  const shot = async (name) => {
    if (!PREFIX) return;
    await sleep(300);
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
    fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}.png`), Buffer.from(png, "base64"));
  };
  const until = async (fn, ms = 8000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  const tooltip = async (locator) => {
    await locator.hover();
    const text = await until(async () => (await page.locator(".tooltip").count()) > 0 && (await page.locator(".tooltip").first().innerText()));
    await page.mouse.move(700, 800);
    await until(async () => (await page.locator(".tooltip").count()) === 0, 2000);
    return text;
  };
  // The column's own tabs, in its top half (its bottom half, split, has its own: lowTabs).
  const sideTabs = () => page.locator('.side-tabs[data-place="top"] .side-tab').evaluateAll((els) => els.map((el) => el.innerText.trim()));
  const shownSideTab = () => page.locator('.side-tabs[data-place="top"] .side-tab-main[data-state="active"]').innerText();
  const lowTabs = () => page.locator('.side-tabs[data-place="low"] .side-tab').evaluateAll((els) => els.map((el) => el.innerText.trim()));
  const menuOn = async (locator) => {
    await locator.click({ button: "right" });
    await page.locator(".menu").waitFor();
    return page.locator(".menu .menu-item .label").allInnerTexts();
  };
  // By its label, whole: "Open in" isn't "Open in Finder".
  const item = (label) => page.locator(".menu .menu-item", { has: page.locator(`.label:text-is("${label}")`) });
  const choose = async (label) => {
    await item(label).click();
    await until(async () => (await page.locator(".menu").count()) === 0, 2000);
  };
  // Into a submenu as a hand goes, across the menu toward it (a jump straight there closes it, as Radix reads it).
  const chooseBeside = async (label) => {
    const box = await item(label).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await choose(label);
  };

  // Its task, from the project's Kanban (the project's row in the sidebar opens it).
  await page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') }).locator(".row-main").click();
  await page.locator('.kanban .task-row[data-title="Where is the port"]').click();
  await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Where is the port");
  const reply = page.locator(".reply:visible").last();
  await reply.waitFor();

  // ---- what's linked: files in the worktree (and absolute paths), by `path:line` or a link to them
  const links = reply.locator(".file-link");
  await until(async () => (await links.count()) === 5);
  const linked = await links.allInnerTexts();
  check(
    JSON.stringify(linked) === JSON.stringify(["app.ts:250", "readme", "guide.md#L3", "logo.png", "logo.bin"]),
    "files a reply mentions are links, by their names (the user's call, Dec 23: \"jst say the filename\"): a path with its line, a link to one, an absolute path",
    linked,
  );
  // Laid out as words: an `a`, never a box a line could break beside (the user's call, Dec 23: "linewrap from ( to the g").
  check((await links.evaluateAll((els) => els.every((el) => el.tagName === "A" && getComputedStyle(el).display === "inline"))), "each an inline link, laid out as the words around it");
  const plainCode = await reply.locator("code:not(.file-link code)").evaluateAll((els) => els.map((el) => el.textContent));
  check(["missing/file.ts", "npm test", "true"].every((c) => plainCode.includes(c)), "but not a path that isn't there, or other code", plainCode);
  check((await reply.locator('a[href="https://example.com"]').count()) === 1, "and a web link stays a web link");
  // Two copies of @lezer/common broke HTML's mixed parser when opening a saved chat. Check the colors too: plain text would hide a regression.
  const html = reply.locator("pre code.language-html");
  await html.locator(".tok-string").waitFor();
  check((await html.textContent()) === '<img src="assets/logo.png"></div>\n', "a saved HTML block opens highlighted, its image tag shown as code");
  const tags = await html.locator(".tok-typeName").evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
  check(tags.length === 2 && tags[0] === tags[1], "an unmatched closing tag keeps the opening tag's color", tags);
  check((await reply.locator("pre .file-link").count()) === 0, "nor anything in a code block");
  // A path on another computer isn't looked at for one (Windows would send it the user's login, a Mac would mount it); an
  // image isn't loaded (from the app's file: page, //host is a file there): it's a link to it, by its words.
  const remote = {
    looks: await app.evaluate(() => globalThis.remoteLooks),
    images: await reply.locator(".markdown img").count(),
    diagram: await reply.locator("a.link", { hasText: "a diagram" }).getAttribute("href"),
  };
  check(remote.looks.length === 0 && plainCode.includes("/net/void-e2e-host/share/a.txt"), "a path on another computer it mentions is never looked at, so it's no link", remote);
  check(remote.images === 0 && remote.diagram === "//void-e2e-host/share/c.png", "an image isn't loaded: it's a link to it, by its words", remote);
  // As any link looks, in `code` or not (the user's call, Dec 23: "file links shoud look like blue links no?"): in --link,
  // underlined, in the reply's font, without code's box.
  const looks = await links.first().evaluate((el) => {
    const probe = document.body.appendChild(Object.assign(document.createElement("span"), { style: "color: var(--link)" }));
    const link = getComputedStyle(probe).color;
    probe.remove();
    const words = getComputedStyle(el.querySelector("code") ?? el);
    const reply = getComputedStyle(el.closest(".markdown"));
    return { line: getComputedStyle(el).textDecorationLine, color: words.color === link, box: words.backgroundColor, font: words.fontFamily === reply.fontFamily && words.fontSize === reply.fontSize, cursor: words.cursor };
  });
  check(looks.line === "underline" && looks.color && looks.box === "rgba(0, 0, 0, 0)" && looks.font && looks.cursor === "pointer", "underlined, in the link color and the reply's font, without code's box, the hand over it", looks);
  check((await tooltip(links.first())) === `${FEATURE}/src/app.ts`, "hovering shows its whole path", await tooltip(links.first()));
  await shot("links");

  // ---- clicking one opens it in the Files tab beside the chat, at its line: the column, hidden till then, with just that
  // tab
  const fileTabs = () => page.locator(".file-tab").evaluateAll((els) => els.map((el) => `${el.querySelector(".label").textContent}${el.classList.contains("selected") ? " *" : ""}`));
  check((await page.locator(".side").count()) === 0 && (await page.locator(".board-pane").count()) === 0, "the column beside the chat starts hidden, nothing beside the chat", await sideTabs());
  await links.first().click();
  const target = page.locator(".code-editor .cm-marked-line");
  await target.waitFor({ timeout: 10000 });
  check(
    JSON.stringify(await sideTabs()) === '["Files"]' && (await shownSideTab()) === "Files" && JSON.stringify(await lowTabs()) === "[]" && JSON.stringify(await fileTabs()) === '["app.ts *"]',
    "clicking opens the file in the Files tab beside the chat, the column's only tab",
    { side: await sideTabs(), low: await lowTabs(), files: await fileTabs() },
  );
  // Its path in a tooltip of the app's (no native title).
  await page.locator(".file-tab.selected .label").hover();
  const tabTip = await page.getByRole("tooltip").textContent({ timeout: 5000 }).catch(() => null);
  check(tabTip === "src/app.ts" && (await page.locator(".file-tab.selected[title]").count()) === 0, "its tab named for it, with its path in the worktree in its tooltip", tabTip);
  check(
    (await target.innerText()).includes("the line to find") && (await page.locator(".code-editor .cm-activeLineGutter").innerText()) === "250",
    "its line stands out, with the cursor on it",
    await page.locator(".code-editor .cm-activeLineGutter").innerText().catch(() => null),
  );
  const inView = async () => {
    const [line, lines] = [await target.boundingBox(), await page.locator(".code-editor .cm-scroller").boundingBox()];
    return !!line && line.y >= lines.y && line.y + line.height <= lines.y + lines.height;
  };
  check(await until(inView, 3000), "and is in view");
  check((await page.locator(".code-editor .cm-line").count()) < 300, "only the lines near the view are drawn", await page.locator(".code-editor .cm-line").count());
  await shot("file");
  // A long line wraps.
  await page.locator(".code-editor .cm-scroller").evaluate((el) => (el.scrollTop = 0));
  await until(async () => (await page.locator(".code-editor .cm-line", { hasText: "export const long" }).count()) === 1);
  const longLine = await page.locator(".code-editor .cm-line", { hasText: "export const long" }).boundingBox();
  check(longLine && longLine.height > 30, "a long line wraps", longLine);

  // Another file opens beside it, in a tab of its own; this one again goes back to its line.
  await links.nth(1).click();
  await until(async () => JSON.stringify(await fileTabs()) === '["app.ts","README.md *"]');
  await page.locator(".markdown-file h1").waitFor();
  check(JSON.stringify(await fileTabs()) === '["app.ts","README.md *"]' && (await page.locator(".code-editor .cm-marked-line").count()) === 0, "a link to a file opens it in a tab beside, with no line to stand out", await fileTabs());
  await links.first().click();
  await until(async () => JSON.stringify(await fileTabs()) === '["app.ts *","README.md"]');
  await target.waitFor({ timeout: 5000 });
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Files"]) && JSON.stringify(await fileTabs()) === '["app.ts *","README.md"]', "opening a file again uses its tab", { side: await sideTabs(), files: await fileTabs() });
  check(await until(inView, 3000), "and goes back to its line");
  // A picture opens in the app the system opens it with (here, a stand-in noting it), never a tab saying "Binary file" (the
  // user's call, Dec 31: "with images you have to be able to ... click"); a binary file that isn't one, in a tab saying so.
  const openedSoFar = opened().length;
  await links.nth(3).click();
  await until(() => opened().length > openedSoFar, 5000);
  check(
    opened().length === openedSoFar + 1 && opened().at(-1).endsWith("assets/logo.png") && !(await fileTabs()).some((tab) => tab.startsWith("logo.png")),
    "a picture a reply links opens in the app the system opens it with, no tab beside the chat",
    { opened: opened(), tabs: await fileTabs() },
  );
  await links.nth(4).click();
  await until(async () => (await fileTabs()).includes("logo.bin *"));
  check((await page.locator(".file-editor-pane .empty-state p").innerText()) === "Binary file", "a binary file says so");
  // The tab follows the file as it changes. (The pointer off the link it clicked first, its tooltip shut: over the line above
  // it, as a link's tooltip is, it can cover another link there.)
  await page.mouse.move(700, 800);
  await until(async () => (await page.locator(".tooltip").count()) === 0, 2000);
  await links.nth(1).click();
  fs.appendFileSync(path.join(FEATURE, "README.md"), "Added since.\n");
  check(!!(await until(async () => (await page.locator(".markdown-file p", { hasText: "Added since." }).count()) === 1, 9000)), "a file's tab shows it as it changes");

  // ---- a Markdown file's own links (docs/design.md, A Markdown file): from the folder it's in, to a file as it reads, to a
  // line in one, and to a heading of its own; one a reply links at a line is as it reads too, going there only in its source
  const read = page.locator(".markdown-file");
  await read.locator(".file-link", { hasText: "guide" }).click();
  await read.locator("h1", { hasText: "Guide" }).waitFor({ timeout: 5000 });
  check((await fileTabs()).includes("guide.md *"), "a link in a Markdown file opens the file it names, as it reads", await fileTabs());
  await read.locator("a", { hasText: "the end" }).click();
  const atEnd = () => read.evaluate((el) => el.scrollTop > 0 && el.querySelector("h2").getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 1);
  check(!!(await until(atEnd, 3000)), "one to its own heading goes to it");
  await read.locator(".file-link", { hasText: "The port" }).click();
  check(!!(await until(async () => (await fileTabs()).includes("app.ts *") && (await inView()), 5000)), "one from its folder, at a line, opens that file there", await fileTabs());
  await links.nth(2).click();
  await read.locator("h1", { hasText: "Guide" }).waitFor({ timeout: 5000 });
  check((await fileTabs()).includes("guide.md *") && (await page.locator(".code-editor").count()) === 0, "a Markdown file linked at a line is as it reads", await fileTabs());
  await page.locator('.file-bar button[aria-label="View source"]').click();
  await page.locator(".code-editor .cm-content").waitFor();
  await links.nth(2).click();
  await target.filter({ hasText: "One." }).waitFor({ timeout: 5000 });
  check((await read.count()) === 0, "in its source already, it goes to the line there");
  await page.locator('.file-tab button[aria-label="Close guide.md"]').click();
  await links.nth(1).click();
  await until(async () => (await fileTabs()).includes("README.md *"));
  // Changes' Edit file goes to its source (the user's call, Dec 27: "edit file should go to code").
  await read.waitFor({ timeout: 5000 });
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator(".side-new-option", { hasText: "Changes" }).click();
  const filesLit = () => page.evaluate(() => !!document.querySelector('.side-tab[data-side-tab="files"][data-linked]'));
  await page.evaluate(() => document.querySelector(".side-tab[data-linked]")?.removeAttribute("data-linked"));
  await page.locator('.changes [data-path="README.md"] button[aria-label="Edit file"]').click();
  check(!!(await until(filesLit, 5000)), "sent from Changes to Files, open already: its tab's lit");
  await page.locator(".code-editor .cm-line", { hasText: "Added since." }).waitFor({ timeout: 5000 });
  check((await shownSideTab()) === "Files" && (await fileTabs()).includes("README.md *") && (await read.count()) === 0, "Edit file, in Changes, opens a Markdown file's source", await fileTabs());
  await page.locator('.side-tab[data-side-tab="changes"]').hover();
  await page.locator('.side-tab[data-side-tab="changes"] .side-tab-close').click();
  await page.locator('.file-bar button[aria-label="Preview"]').click();
  await read.waitFor({ timeout: 5000 });

  // ---- a web link opens in a browser tab of its own beside the chat; ⌘-clicked, in the system's browser (here, a stand-in)
  await app.evaluate(({ shell }) => {
    globalThis.__opened = [];
    shell.openExternal = async (url) => void globalThis.__opened.push(url);
  });
  const browsers = () => page.locator('.side-tabs .side-tab[data-side-tab="browser"]').count();
  const webLink = reply.locator('a[href="https://example.com"]');
  await webLink.click();
  await until(async () => (await browsers()) === 1, 5000);
  const lit = await page.locator('.side-tab[data-side-tab="browser"][data-linked]').count();
  const inBrowser = { browsers: await browsers(), shown: await page.locator('.side-tabs[data-place="top"] .side-tab.selected').getAttribute("data-side-tab"), outside: await app.evaluate(() => globalThis.__opened), lit };
  await webLink.click({ modifiers: ["Meta"] });
  await until(async () => (await app.evaluate(() => globalThis.__opened)).length === 1, 5000);
  const outside = { browsers: await browsers(), opened: await app.evaluate(() => globalThis.__opened) };
  check(
    inBrowser.browsers === 1 && inBrowser.shown === "browser" && inBrowser.outside.length === 0 && lit === 0 && outside.browsers === 1 && JSON.stringify(outside.opened) === '["https://example.com"]',
    "a web link, clicked, opens in a browser tab beside the chat, in front, not lit; ⌘-clicked, in the system's browser, and no tab",
    { inBrowser, outside },
  );
  // One to a comment on a line of a pull request: on GitHub, which goes to it (a PR tab would only show its files).
  for (const words of ["its line", "in its files"]) await reply.locator(`a:text-is("${words}")`).click();
  await until(async () => (await app.evaluate(() => globalThis.__opened)).length === 3, 5000);
  const lineNote = { opened: (await app.evaluate(() => globalThis.__opened)).slice(1), prTabs: await page.locator('.side-tabs .side-tab[data-side-tab="pr"]').count(), browsers: await browsers() };
  check(JSON.stringify(lineNote) === JSON.stringify({ opened: ["https://github.com/acme/demo/pull/7#discussion_r101", "https://github.com/acme/demo/pull/7/files#r101"], prTabs: 0, browsers: 1 }), "a link to a comment on a line of a pull request opens on GitHub, in the system's browser, and no tab", lineNote);
  // Clicked again (another tab in front meanwhile), and double-clicked: it opens once, as in a browser; its tab comes to the
  // front, lit as what a link into Settings goes to is (docs/design.md, Lit), the ring inside it: watched for from before the click.
  const shownTab = () => page.locator('.side-tabs[data-place="top"] .side-tab.selected').getAttribute("data-side-tab");
  await page.locator('.side-tabs[data-place="top"] .side-tab:not([data-side-tab="browser"]) .side-tab-main').first().click();
  await until(async () => (await shownTab()) !== "browser", 3000);
  const before = await shownTab();
  const ringed = page
    .waitForFunction(() => {
      const el = document.querySelector('.side-tab[data-side-tab="browser"][data-linked]');
      return el && `${el.dataset.sideTab}: ${getComputedStyle(el).animationName}`;
    }, null, { timeout: 5000 })
    .then((handle) => handle.jsonValue(), () => null);
  await webLink.click();
  await until(async () => (await shownTab()) === "browser", 3000);
  const ring = await ringed;
  await webLink.dblclick();
  await sleep(1000);
  const again = { before, browsers: await browsers(), shown: await shownTab(), ring };
  check(again.before !== "browser" && again.browsers === 1 && again.shown === "browser" && ring === "browser: linked-in", "clicked again, or double-clicked, a web link opens once: its tab comes to the front, lit, and no other opens", again);
  await page.locator('.side-tabs .side-tab[data-side-tab="browser"]').hover();
  await page.locator('.side-tabs .side-tab[data-side-tab="browser"] .side-tab-close').click();
  // A file link ⌘-clicked: in the app the system opens it with (macOS's open, noted here), not beside the chat.
  const openedBefore = opened().length;
  await links.first().click({ modifiers: ["Meta"] });
  await until(() => opened().length > openedBefore, 5000);
  check(opened().length === openedBefore + 1 && opened().at(-1).endsWith("src/app.ts"), "a file link ⌘-clicked opens in the app the system opens it with", opened());
  // What's opened from here on, from none.
  fs.rmSync(OPENED, { force: true });
  await links.first().click();

  // ---- right-click: open it in an editor or Finder, or copy its path
  const items = await menuOn(links.first());
  check(
    JSON.stringify(items) === JSON.stringify(["Open in", "Copy path", "Copy relative path"]),
    "right-clicking one: Open in, Copy path, Copy relative path",
    items,
  );
  await shot("menu");
  await choose("Copy relative path");
  await menuOn(links.first());
  await choose("Copy path");
  await menuOn(links.nth(2));
  await choose("Copy relative path");
  check(
    JSON.stringify(await page.evaluate(() => window.copied)) === JSON.stringify(["src/app.ts", `${FEATURE}/src/app.ts`, "docs/guide.md"]),
    "copying gives its path in the worktree, or its whole path (an absolute one's too)",
    await page.evaluate(() => window.copied),
  );

  // ---- Open in: beside it, the editors installed, then Finder, words only
  const editors = await page.evaluate(() => window.api.editors());
  const known = ["VS Code", "VSCodium", "Cursor", "Windsurf", "Zed", "Xcode"];
  const openIn = async () => {
    await menuOn(links.first());
    await page.locator(".menu .menu-item", { hasText: /^Open in$/ }).hover();
    await item("Finder").waitFor();
  };
  await openIn();
  const submenu = page.locator(".menu").filter({ has: page.locator('.menu-item .label:text-is("Finder")') });
  const beside = await submenu.locator(".menu-item .label").allInnerTexts();
  // Each by its number's key, in order, Finder's after the editors'.
  const numbers = await submenu.locator(".menu-item").evaluateAll((els) => els.map((el) => el.getAttribute("aria-keyshortcuts")));
  check(JSON.stringify(numbers) === JSON.stringify([...editors.map((_, i) => String(i + 1)), String(editors.length + 1)]), "each with its number's key: 1, 2… in order, Finder the next", numbers);
  check(
    JSON.stringify(beside) === JSON.stringify([...editors.map((e) => e.name), "Finder"]) && editors.every((e) => known.includes(e.name)),
    "hovering Open in shows the editors installed, then Finder",
    { beside, editors: editors.map((e) => e.name) },
  );
  const icons = await submenu.locator(".menu-item").evaluateAll((els) => els.filter((el) => el.querySelector("img, svg")).length);
  check(icons === 0, "no icons beside them: their names alone", icons);
  const [subBox, parentBox] = [await submenu.boundingBox(), await page.locator(".menu").first().boundingBox()];
  check(subBox.x >= parentBox.x + parentBox.width - 8, "the editors open to the right of the menu", { subBox, parentBox });
  await shot("open-in");
  await chooseBeside("Finder");
  await until(() => opened().length === 1, 5000);
  check(JSON.stringify(opened()) === JSON.stringify([`-R ${FEATURE}/src/app.ts`]), "Finder shows it in its folder there", opened());
  if (editors.length > 0) {
    await openIn();
    await chooseBeside(editors[0].name);
    await until(() => opened().length === 2, 5000);
    const [, editorArgs] = opened();
    check(/^-a \/.+\.app /.test(editorArgs ?? "") && editorArgs.endsWith(` ${FEATURE}/src/app.ts`), `${editors[0].name} opens it in that app`, opened());
  }

  // ---- + adds a new tab at the end (the top half's +, in that half)
  await page.click('.side-tabs[data-place="top"] button[aria-label="New tab"]');
  await page.locator('.side-body[data-place="top"] .side-new').waitFor();
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Files", "New tab"]) && (await shownSideTab()) === "New tab", "+ adds a new tab at the end", await sideTabs());
  await shot("new-tab");
  await openByHand(page);
  await page.click('.side-body[data-place="top"] .side-new-option:has-text("CI")');
  await until(async () => (await shownSideTab()) === "CI");
  check(JSON.stringify(await sideTabs()) === JSON.stringify(["Files", "CI"]), "which becomes what's chosen where it is", await sideTabs());

  // ---- ⌘W acts where the user is (docs/design.md, The side column): in the column once they open a tab in it, from the chat
  // too, so that tab closes and the chat's × is never asked; back in the chat once they type there
  const command = (name) => app.evaluate(({ BrowserWindow }, name) => BrowserWindow.getAllWindows()[0].webContents.send("app:command", name, false), name);
  const asked = () => page.locator(".alert").count();
  const box = page.locator(".thread-composer [role=textbox]");
  const sideButton = page.locator('.panel-toggles button[aria-label="Side panel"]');
  await sideButton.click();
  await page.locator(".side").waitFor({ state: "detached" });
  await box.click();
  await sideButton.click();
  await page.locator(".side").waitFor();
  await command("close-tab");
  await until(async () => (await sideTabs()).length === 1, 3000);
  check(JSON.stringify(await sideTabs()) === '["Files"]' && (await asked()) === 0, "the column opened by its button in the chat's header: ⌘W closes its tab in front, not the chat", { side: await sideTabs(), asked: await asked() });
  // The link clicked keeps the focus, and is given it again as the window's come back to: no move of the user's.
  await webLink.click();
  await until(async () => (await browsers()) === 1, 5000);
  await webLink.evaluate((el) => el.dispatchEvent(new FocusEvent("focusin", { bubbles: true })));
  await command("close-tab");
  await until(async () => (await browsers()) === 0, 3000);
  check((await browsers()) === 0 && (await asked()) === 0, "a web link clicked in the chat, the window left and come back to: ⌘W closes the link's tab", { side: await sideTabs(), asked: await asked() });
  const filesOpen = (await fileTabs()).length;
  await menuOn(page.locator('.file-node[data-path="README.md"]'));
  await choose("Copy path");
  await command("close-tab");
  await until(async () => (await fileTabs()).length === filesOpen - 1, 3000);
  check((await fileTabs()).length === filesOpen - 1 && (await asked()) === 0, "a file's menu used there first: ⌘W still closes the file in front", { files: await fileTabs(), asked: await asked() });
  // ⌥⌘B leaves the focus in the chat's box.
  await box.click();
  await command("toggle-side");
  await page.locator(".side").waitFor({ state: "detached" });
  await command("toggle-side");
  await page.locator(".side").waitFor();
  await page.keyboard.type("x");
  await command("close-tab");
  const left = !!(await until(async () => (await page.locator(".kanban .board-title").count()) === 1, 5000)) && (await asked()) === 0;
  await page.click('.kanban .task-row[data-title="Where is the port"]');
  await page.locator(".side").waitFor();
  check(left && JSON.stringify(await sideTabs()) === '["Files"]', "opened by ⌥⌘B, then typed on in the chat's box: ⌘W leaves the chat for its board, the column's tab kept", { left, side: await sideTabs() });

  // ---- the agent is told to write files so
  await page.fill(".thread-composer [role=textbox]", "/system");
  await page.press(".thread-composer [role=textbox]", "Enter");
  // The reply to this message, right after it: not the one before it, which may be saved later.
  const system = await until(() => {
    const { messages } = saved(A);
    const asked = messages.findLastIndex((m) => m.role === "user" && m.text === "/system");
    const reply = asked >= 0 ? messages[asked + 1] : undefined;
    return reply?.role === "assistant" && reply.text;
  }, 15000);
  check(String(system).includes("put its path from the worktree in backticks, with a line number if that helps"), "the agent is asked to write files' paths so they link", String(system).slice(-400));

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
