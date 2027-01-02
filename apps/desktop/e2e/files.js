// The column beside the chat: hidden to start though the chat has changes, opened on a new tab (+ adding more at the
// end), the terminal as a tab, and the Files tab: the worktree's files (not ignored ones), each opened as a tab
// over an editor with syntax colors, edited and saved with ⌘S (its task's line counts on the Kanban following at once); a
// file's menu in the tree and on its tab (Open in an editor); and Changes: each file's row (icon, name, folder, counts, ↗
// and ⋯), its lines in syntax colors, and right-click Edit file, at its line.
// Usage: node e2e/files.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const { checkTabOverlay } = require("./lib/tabOverlay");
const PREFIX = shotPrefix();
const WORK = path.join(TMP, "files");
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
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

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
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(REPO, file)), { recursive: true });
  fs.writeFileSync(path.join(REPO, file), text);
};
const APP_TS = Array.from({ length: 60 }, (_, i) => (i === 0 ? 'import { start } from "./util/start";' : i === 1 ? "export const port = 3000; // the port" : `export function step${i}(n: number): number {\n  return n + ${i};\n}`)).join("\n");
write("src/app.ts", `${APP_TS}\n`);
write("src/util/start.ts", "export function start() {}\n");
write("README.md", "# Demo\n\nHow to run it.\n");
write(".gitignore", "node_modules/\ndist/\n");
write(".gitkeep", "");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "feature", FEATURE);
// Ignored files aren't listed; a new one that isn't ignored is.
fs.mkdirSync(path.join(FEATURE, "node_modules/pkg"), { recursive: true });
fs.writeFileSync(path.join(FEATURE, "node_modules/pkg/index.js"), "module.exports = 1;\n");
fs.mkdirSync(path.join(FEATURE, "dist"));
fs.writeFileSync(path.join(FEATURE, "dist/out.js"), "1;\n");
fs.writeFileSync(path.join(FEATURE, "notes.txt"), "a new file\n");
// An empty file deleted: no lines, but a row in Changes.
fs.rmSync(path.join(FEATURE, ".gitkeep"));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
const at = Date.now() - 10 * 60_000;
const chat = { id: "aaaaaaaa-0000-4000-8000-000000000001", projectId: "p-demo", worktreePath: FEATURE, worktreeLabel: "feature", title: "Work on it", createdAt: at, updatedAt: at, readAt: at, messages: [{ id: "m-1", role: "user", text: "Work on it", createdAt: at }] };
fs.writeFileSync(path.join(DATA, "threads", `${chat.id}.json`), JSON.stringify(chat));
const onDisk = (file) => fs.readFileSync(path.join(FEATURE, file), "utf8");

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA },
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 900));
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.emulateMedia({ colorScheme: null });
  // Its colors are light's (the app's dark till a theme's picked).
  await page.evaluate(() => window.api.setTheme("light"));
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
  const sideTabs = () => page.locator(".side-tabs .side-tab").evaluateAll((els) => els.map((el) => el.innerText.trim()));
  const shownSideTab = () => page.locator('.side-tabs .side-tab-main[data-state="active"]').innerText();
  const newTab = () => page.click('.side-tabs button[aria-label="New tab"]');
  const choose = async (kind) => {
    await openByHand(page);
    await page.locator(".side-new-option", { hasText: kind }).click();
  };
  const node = (p) => page.locator(`.file-node[data-path="${p}"]`);
  const nodes = () => page.locator(".file-node").evaluateAll((els) => els.map((el) => el.dataset.path));
  const fileTabs = () => page.locator(".file-tab").evaluateAll((els) => els.map((el) => `${el.querySelector(".label").textContent}${el.querySelector(".file-tab-unsaved") ? " •" : ""}${el.classList.contains("selected") ? " *" : ""}`));
  const editorText = () => page.locator(".code-editor .cm-content").innerText();

  // The project's board (the app opens on it; its row in the sidebar opens it), and the task's row there.
  const projectRow = page.locator(".tree .row", { has: page.locator('.row-main .label:text-is("demo")') });
  const taskRow = page.locator('.kanban .task-row[data-title="Work on it"]');
  await projectRow.locator(".row-main").click();
  await taskRow.waitFor({ timeout: 8000 });
  const openTask = async () => {
    await taskRow.click();
    await page.waitForFunction(() => document.querySelector(".page-title .bar-title")?.textContent === "Work on it");
  };
  await openTask();
  await page.locator(".thread-composer [role=textbox]").waitFor();

  // ---- a chat with changes starts with its column hidden, its button not pressed: Changes opens only when it's chosen. Its
  // button opens it on a new tab; + adds another at the end.
  const sideButton = page.locator('.panel-toggles button[aria-label="Side panel"]');
  /** Each half's tabs, its top's then its bottom's ("name *" the one in front). */
  const halves = () => page.locator(".side-tabs").evaluateAll((bars) => bars.map((bar) => [...bar.querySelectorAll(".side-tab")].map((el) => `${el.innerText.trim()}${el.classList.contains("selected") ? " *" : ""}`)));
  // Its changes counted (its tab's lines): they're known, and still nothing's beside it.
  await page.locator(".main-tab-item .main-tab-lines").waitFor({ timeout: 5000 });
  const first = { halves: await halves(), pressed: await sideButton.getAttribute("aria-pressed") };
  check(same(first, { halves: [], pressed: "false" }), "a chat with changes starts with its column hidden: Changes doesn't open by itself", first);
  await sideButton.click();
  await page.locator(".side").waitFor();
  check(same(await sideTabs(), ["New tab"]) && (await shownSideTab()) === "New tab", "its button opens it on a new tab", await sideTabs());
  const options = await page.locator(".side-new-option .label").allInnerTexts();
  check(
    same(options, ["Side Chat", "Background", "Changes", "Files", "Terminal", "Browser", "PR", "CI"]),
    "offering, all at once, a side chat and Background, then changes and files (no Board: the board's the sidebar's), the terminal and the browser, a PR review and CI Overview",
    options,
  );
  // Side Chat and Terminal alone have a key at their right, said to a screen reader too (the user's call, Dec 31: "should just be
  // cmd+; is ok ^` is ok").
  const keyed = await page.locator(".side-new-option").evaluateAll((els) =>
    els.filter((el) => el.querySelector(".side-new-key") || el.hasAttribute("aria-keyshortcuts")).map((el) => [el.querySelector(".label").textContent, el.querySelector(".side-new-key")?.textContent ?? null, el.getAttribute("aria-keyshortcuts")]),
  );
  const mac = process.platform === "darwin";
  check(same(keyed, [["Side Chat", mac ? "⌘;" : "Ctrl+;", mac ? "Meta+;" : "Control+;"], ["Terminal", mac ? "⌃`" : "Ctrl+`", "Control+`"]]), "Side Chat and Terminal alone show a key: ⌘; and ⌃`", keyed);
  // Its choices, 280 wide with room for it; the column dragged to its narrowest (260), each still whole, Changes' lines counted: no
  // name cut short, nothing past its row. And a shortcut (Keys) on one line, as wide as its keys, whatever it's in (here a box 10
  // wide, its keys three times over).
  await page.locator(".side-new-option .line-counts").waitFor({ timeout: 8000 });
  const choices = () =>
    page.evaluate(() => {
      const rows = [...document.querySelectorAll(".side-new-option")];
      const cut = rows.filter((row) => row.querySelector(".label").scrollWidth > row.querySelector(".label").clientWidth || row.scrollWidth > row.clientWidth).map((row) => row.textContent);
      return { side: Math.round(document.querySelector(".side-body").getBoundingClientRect().width), wide: [...new Set([...document.querySelectorAll(".side-new-group")].map((g) => g.getBoundingClientRect().width))], counted: !!document.querySelector(".side-new-option .line-counts"), cut };
    });
  const roomy = await choices();
  check(same(roomy.wide, [280]) && roomy.counted && roomy.cut.length === 0, "a new tab's choices are 280 wide, each whole", roomy);
  const edge = async () => {
    const box = await page.locator(".main-split > .split-handle").boundingBox();
    return { x: box.x + box.width / 2, y: box.y + 200 };
  };
  const dragEdge = async (to) => {
    const from = await edge();
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to, from.y, { steps: 10 });
    await page.mouse.up();
  };
  const was = await edge();
  await dragEdge(was.x + 800);
  await until(async () => (await choices()).side <= 261);
  const narrow = await choices();
  check(Math.abs(narrow.side - 260) <= 1 && narrow.wide[0] < 280 && narrow.counted && narrow.cut.length === 0, "the column at its narrowest (260), each is still whole, its name, its lines and its key", narrow);
  await dragEdge(was.x);
  await until(async () => Math.abs((await choices()).side - roomy.side) <= 2);
  const squeezed = await page.evaluate(() => {
    const key = document.querySelector(".side-new-key");
    const box = document.createElement("div");
    box.style.cssText = "position: fixed; display: flex; width: 10px";
    const keys = key.cloneNode(true);
    for (const part of [...key.children, ...key.children]) keys.append(part.cloneNode(true));
    box.append(keys);
    document.body.append(box);
    const typed = [...keys.querySelectorAll(".key-typed")].map((el) => Math.round(el.getBoundingClientRect().top));
    const got = { typed: typed.length, lines: new Set(typed).size, squeezed: keys.scrollWidth > keys.clientWidth };
    box.remove();
    return got;
  });
  check(squeezed.typed >= 3 && squeezed.lines === 1 && !squeezed.squeezed, "a shortcut never wraps, nor is squeezed, in a box narrower than it is", squeezed);
  await choose("Changes");
  // It shows once what it shows is read, drawn whole.
  await until(async () => (await shownSideTab()) === "Changes");
  await newTab();
  check(same(await sideTabs(), ["Changes", "New tab"]) && (await shownSideTab()) === "New tab", "+ adds a new tab at the end", await sideTabs());

  // ---- the terminal is a tab, not a pane under the chat
  await choose("Terminal");
  await page.locator(".side-body .xterm").waitFor({ timeout: 10000 });
  check(same(await sideTabs(), ["Changes", "Terminal"]) && (await page.locator(".terminal-pane, #terminal").count()) === 0, "the terminal is a tab in the column, with none under the chat", await sideTabs());
  check(same(await page.locator(".panel-toggles button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))), ["Full screen", "Side panel"]), "the header's buttons are the side panel's alone, its Full screen first (no board panel's)");
  await shot("terminal");

  // ---- Files: the worktree's files, not ignored ones
  await newTab();
  await choose("Files");
  await page.locator(".file-node").first().waitFor({ timeout: 10000 });
  check(same(await sideTabs(), ["Changes", "Terminal", "Files"]) && (await shownSideTab()) === "Files", "Files is a tab of its own", await sideTabs());
  await checkTabOverlay(page, page.locator('.side-tab[data-side-tab="files"]'), check);
  check(same(await nodes(), ["src", ".gitignore", "notes.txt", "README.md"]), "it lists the worktree's files, folders first, without what git ignores", await nodes());
  // A folder git doesn't know is listed as it is on disk, its links not followed (one to / would be the whole disk, one into
  // /net/<host> mounted).
  const plain = path.join(WORK, "plain");
  fs.mkdirSync(path.join(plain, "docs"), { recursive: true });
  fs.writeFileSync(path.join(plain, "docs", "a.md"), "a\n");
  fs.mkdirSync(path.join(WORK, "away"));
  fs.writeFileSync(path.join(WORK, "away", "far.md"), "far\n");
  fs.symlinkSync(path.join(WORK, "away"), path.join(plain, "linked"));
  const plainFiles = await page.evaluate((folder) => window.api.listFiles(folder), plain);
  check(same(plainFiles, ["docs/a.md"]), "a folder git doesn't know: its files, its links not followed", plainFiles);
  await node("src").click();
  await until(async () => (await nodes()).includes("src/app.ts"));
  check(same(await nodes(), ["src", "src/util", "src/app.ts", ".gitignore", "notes.txt", "README.md"]), "clicking a folder opens it", await nodes());
  await node("src/app.ts").click();
  await page.locator(".code-editor .cm-content").waitFor({ timeout: 10000 });
  check(same(await fileTabs(), ["app.ts *"]), "clicking a file opens it, as a tab of its own", await fileTabs());
  await checkTabOverlay(page, page.locator(".file-tab"), check);
  // Its first tab 2 in from the bar's left, as from its top and bottom, as every bar's of tabs is (Mathew's calls, Jan 2:
  // "horizontal space between tab and wall is too big in right sidebar compared to main session tabs", "you dindt fix this in
  // general"; against the bar's edge till then).
  const fileInset = await page.evaluate(() => {
    const [bar, tab] = [document.querySelector(".file-bar"), document.querySelector(".file-tabs .file-tab")].map((el) => el.getBoundingClientRect());
    return { left: Math.round((tab.left - bar.left) * 10) / 10, top: Math.round((tab.top - bar.top) * 10) / 10 };
  });
  check(fileInset.left === 2 && fileInset.top === 2, "its first tab 2 in from the bar's left, as from its top, as the chat's are", fileInset);
  check((await editorText()).startsWith('import { start } from "./util/start";'), "in an editor", (await editorText()).slice(0, 80));
  await until(async () => (await page.locator(".code-editor .tok-keyword").count()) > 0, 5000);
  const colors = await page.evaluate(() => ({
    keyword: getComputedStyle(document.querySelector(".code-editor .tok-keyword")).color,
    comment: getComputedStyle(document.querySelector(".code-editor .tok-comment")).color,
    text: getComputedStyle(document.querySelector(".code-editor .cm-content")).color,
  }));
  check(colors.keyword === "rgb(207, 34, 46)" && colors.comment === "rgb(110, 119, 129)" && colors.keyword !== colors.text, "with TypeScript's syntax colored", colors);
  check((await node("src/app.ts").getAttribute("class")).includes("selected"), "and its row picked out in the tree");
  await shot("files");

  // ---- a file's menu, in the tree and on its tab: Open in (an editor, or Finder); its path
  const FILE_MENU = ["Open in", "Copy path", "Copy relative path"];
  const menuItems = async () => {
    await page.locator(".menu").first().waitFor();
    return page.locator(".menu .menu-item .label").allInnerTexts();
  };
  await node("src/app.ts").click({ button: "right" });
  check(same(await menuItems(), FILE_MENU), "right-clicking a file in the tree: Open in, Copy path, Copy relative path", await menuItems());
  await page.locator(".menu .menu-item", { hasText: /^Open in$/ }).hover();
  // Into the submenu as a hand goes, across the menu toward it (a jump straight there closes it, as Radix reads it).
  const finder = page.locator(".menu .menu-item", { has: page.locator('.label:text-is("Finder")') });
  const box = await finder.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
  await finder.click();
  await until(() => opened().length > 0, 5000);
  check(same(opened(), [`-R ${FEATURE}/src/app.ts`]), "its Open in › Finder shows that file in its folder there", opened());
  // A folder's the same (the user's call, Dec 31: "I can't right click on folders"), its Finder opening it there.
  await node("src").click({ button: "right" });
  check(same(await menuItems(), FILE_MENU), "right-clicking a folder in the tree: the same menu", await menuItems());
  await page.locator(".menu .menu-item", { hasText: /^Open in$/ }).hover();
  const folderFinder = await finder.boundingBox();
  await page.mouse.move(folderFinder.x + folderFinder.width / 2, folderFinder.y + folderFinder.height / 2, { steps: 12 });
  await finder.click();
  await until(() => opened().length > 1, 5000);
  check(same(opened().at(-1), `${FEATURE}/src`), "a folder's Open in › Finder opens it there", opened());
  // A click in a row's menu is the menu's alone: the folder stays open, as it was.
  check((await nodes()).includes("src/app.ts"), "and picking from a folder's menu leaves it open", await nodes());
  await page.locator(".file-tab", { hasText: "app.ts" }).click({ button: "right" });
  check(same(await menuItems(), FILE_MENU), "nor does a file's tab differ: the same menu", await menuItems());
  await page.keyboard.press("Escape");
  await until(async () => (await page.locator(".menu").count()) === 0, 2000);

  // ---- no setting picks a default to open in: Settings › Toggles has no Editor
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".settings-nav-item", { hasText: /^Toggles$/ }).click();
  await page.locator('.settings-page .settings-section[data-state="active"] .setting').first().waitFor();
  check((await page.locator('.settings-page button[aria-label="Editor"]').count()) === 0, "Settings › Toggles has no Editor to pick a default from");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });

  // ---- editing: dots on its tab and in the tree until ⌘S saves it; keys go through the app's own handling of them
  const keys = (events) =>
    app.evaluate(({ BrowserWindow }, events) => {
      const wc = BrowserWindow.getAllWindows()[0].webContents;
      for (const event of events) wc.sendInputEvent(event);
    }, events);
  const typeKeys = (text) => keys([...text].flatMap((c) => [{ type: "keyDown", keyCode: c }, { type: "char", keyCode: c }, { type: "keyUp", keyCode: c }]));
  const press = (keyCode, ...modifiers) => keys([{ type: "keyDown", keyCode, modifiers }, { type: "keyUp", keyCode, modifiers }]);
  const unsavedIn = (p) => node(p).locator(".file-node-unsaved").count();
  await page.locator(".code-editor .cm-line", { hasText: "the port" }).click();
  await press("End");
  await typeKeys("Edited");
  await until(async () => same(await fileTabs(), ["app.ts • *"]), 3000);
  check(same(await fileTabs(), ["app.ts • *"]), "typing edits the file, and marks its tab unsaved", await fileTabs());
  check((await unsavedIn("src/app.ts")) === 1 && (await unsavedIn("src")) === 1 && (await unsavedIn("src/util")) === 0, "and its row in the tree, and the folder it's in", {
    file: await unsavedIn("src/app.ts"),
    folder: await unsavedIn("src"),
    other: await unsavedIn("src/util"),
  });
  check(!onDisk("src/app.ts").includes("Edited"), "not saved yet");
  await shot("unsaved");
  await press("S", "meta");
  await until(() => onDisk("src/app.ts").includes("export const port = 3000; // the portEdited"));
  check(onDisk("src/app.ts").includes("export const port = 3000; // the portEdited"), "⌘S saves it", onDisk("src/app.ts").split("\n")[1]);
  await until(async () => same(await fileTabs(), ["app.ts *"]) && (await unsavedIn("src/app.ts")) === 0, 3000);
  check(same(await fileTabs(), ["app.ts *"]) && (await unsavedIn("src/app.ts")) === 0 && (await unsavedIn("src")) === 0, "and the dots go", await fileTabs());
  // ⌘S saves the file in front wherever in the tab the focus is: here, the tree.
  await page.locator(".code-editor .cm-line", { hasText: "the portEdited" }).click();
  await press("End");
  await typeKeys("Again");
  await node("src/util").click();
  await until(async () => (await nodes()).includes("src/util/start.ts"));
  await press("S", "meta");
  await until(() => onDisk("src/app.ts").includes("// the portEditedAgain"));
  check(onDisk("src/app.ts").includes("// the portEditedAgain") && same(await fileTabs(), ["app.ts *"]), "⌘S with the tree focused saves the file in front too", await fileTabs());
  // A line added, and saved; then back on the board (its rows have no line counts: what's changed is the task's Changes tab's).
  await page.locator(".code-editor .cm-line", { hasText: "the portEditedAgain" }).click();
  await press("End");
  await press("Enter");
  await typeKeys("Added");
  await press("S", "meta");
  await until(() => onDisk("src/app.ts").includes("\nAdded\n"), 3000);
  check(onDisk("src/app.ts").includes("\nAdded\n"), "a line added in the app, and saved, is on disk");
  await page.locator(".page-title .crumb").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  // Back on the task, as it was left: its Files tab in front, the file open (its folder opened again in the tree).
  await openTask();
  await page.locator(".code-editor .cm-content").waitFor({ timeout: 10000 });
  if ((await node("src/util").count()) === 0) await node("src").click();
  await until(async () => (await nodes()).includes("src/util"));
  await node("src/util").click();
  await page.locator(".code-editor .cm-line", { hasText: "the portEditedAgain" }).click();
  await press("End");
  for (let i = 0; i < "EditedAgain".length; i++) await press("Backspace");
  await press("S", "meta");
  await until(() => onDisk("src/app.ts").includes("export const port = 3000; // the port\n"));
  check(onDisk("src/app.ts").includes("export const port = 3000; // the port\n"), "and deleting and saving again leaves it as it was");
  // An edit back to how the file is isn't unsaved.
  await typeKeys("x");
  await press("Backspace");
  await sleep(300);
  check(same(await fileTabs(), ["app.ts *"]) && (await unsavedIn("src/app.ts")) === 0, "an edit undone by hand leaves it unchanged, with no dot", await fileTabs());

  // Another file opens beside it; edits are kept while another is in front.
  await node("README.md").click();
  // A Markdown file as it reads first, its source a click away (docs/design.md, A Markdown file).
  const read = page.locator(".markdown-file");
  await read.locator("h1", { hasText: /^Demo$/ }).waitFor({ timeout: 5000 });
  check(same(await fileTabs(), ["app.ts", "README.md *"]) && (await page.locator(".code-editor").count()) === 0, "another file opens in a tab beside it, in front: a Markdown file, as it reads", await fileTabs());
  await shot("markdown");
  await page.locator('.file-bar button[aria-label="View source"]').click();
  await until(async () => (await editorText()).startsWith("# Demo"));
  check((await read.count()) === 0, "its button shows its source, to edit");
  await page.locator(".code-editor .cm-line", { hasText: "How to run it." }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Quickly.");
  await page.locator(".file-tab", { hasText: "app.ts" }).locator(".file-tab-main").click();
  await until(async () => (await editorText()).startsWith("import"));
  await page.locator(".file-tab", { hasText: "README.md" }).locator(".file-tab-main").click();
  await until(async () => (await editorText()).startsWith("# Demo"));
  check((await editorText()).includes("How to run it. Quickly.") && same(await fileTabs(), ["app.ts", "README.md • *"]), "an unsaved edit is kept while another file's in front", await fileTabs());
  await page.locator('.file-bar button[aria-label="Preview"]').click();
  await read.waitFor({ timeout: 5000 });
  check((await read.innerText()).includes("How to run it. Quickly.") && same(await fileTabs(), ["app.ts", "README.md • *"]), "shown as it reads again, its unsaved edit's in it", await read.innerText());
  await page.locator('.file-bar button[aria-label="View source"]').click();
  await until(async () => (await editorText()).startsWith("# Demo"));
  // Move keyboard focus off the tab before checking pointer-only behavior.
  await page.locator(".code-editor .cm-content").click();
  await checkTabOverlay(page, page.locator(".file-tab", { hasText: "README.md" }), check);
  // Its ×, pointed at: a background behind it, as every ×. Closing it asks first.
  await page.locator(".file-tab", { hasText: "README.md" }).locator(".file-tab-close").hover();
  const fileX = await page.locator(".file-tab", { hasText: "README.md" }).locator(".file-tab-close").evaluate((el) => getComputedStyle(el).backgroundColor);
  check(fileX !== "rgba(0, 0, 0, 0)", "a file tab's × pointed at: a background behind it, as every ×", fileX);
  await page.locator(".file-tab", { hasText: "README.md" }).locator(".file-tab-close").click();
  const ask = page.getByRole("alertdialog");
  await ask.waitFor({ timeout: 5000 });
  check((await ask.innerText()).includes("Close README.md?") && (await ask.innerText()).includes("This will discard the current changes."), "closing a file with unsaved edits asks first", await ask.innerText());
  await ask.getByRole("button", { name: "Discard edits" }).click();
  await until(async () => same(await fileTabs(), ["app.ts *"]));
  check(same(await fileTabs(), ["app.ts *"]) && onDisk("README.md") === "# Demo\n\nHow to run it.\n", "discarding closes it, the file as it was", await fileTabs());
  // ⌘W where the files are closes the file in front, not the Files tab; asking first, as its × does, when it has unsaved edits.
  await node("README.md").click();
  await until(async () => same(await fileTabs(), ["app.ts", "README.md *"]));
  check((await read.count()) === 1, "closed and opened again, a Markdown file's as it reads");
  await read.locator("p", { hasText: "How to run it." }).click();
  await press("W", "meta");
  await until(async () => same(await fileTabs(), ["app.ts *"]), 3000);
  check(same(await fileTabs(), ["app.ts *"]) && (await sideTabs()).includes("Files") && (await shownSideTab()) === "Files", "⌘W in the Files tab closes the file in front, and the Files tab stays", { files: await fileTabs(), side: await sideTabs() });
  await page.locator(".code-editor .cm-line", { hasText: "the port" }).click();
  await press("End");
  await typeKeys("X");
  await until(async () => same(await fileTabs(), ["app.ts • *"]), 3000);
  await press("W", "meta");
  await ask.waitFor({ timeout: 5000 });
  check((await ask.innerText()).includes("Close app.ts?"), "with unsaved edits, ⌘W asks first", await ask.innerText());
  await ask.getByRole("button", { name: "Cancel" }).click();
  await ask.waitFor({ state: "detached", timeout: 5000 });
  check(same(await fileTabs(), ["app.ts • *"]), "and Cancel keeps it, edits and all", await fileTabs());
  await page.locator(".code-editor .cm-line", { hasText: "the port" }).click();
  await press("End");
  await press("Backspace");
  await until(async () => same(await fileTabs(), ["app.ts *"]), 3000);

  // A change made elsewhere shows.
  fs.writeFileSync(path.join(FEATURE, "src/app.ts"), onDisk("src/app.ts").replace("// the port", "// the port, changed by the agent"));
  check(!!(await until(async () => (await editorText()).includes("changed by the agent"), 9000)), "a change on disk shows in the editor");

  // ---- Changes: a row for each file, its lines under it in syntax colors
  await page.locator(".side-tabs .side-tab", { hasText: "Changes" }).locator(".side-tab-main").click();
  const changed = page.locator(".changes tr", { hasText: "changed by the agent" }).first();
  await changed.waitFor({ timeout: 10000 });
  const rows = await page.locator(".changes .changed-file").evaluateAll((els) =>
    els.map((el) => ({
      type: el.dataset.type,
      name: el.querySelector(".changed-file-name").textContent,
      folder: el.querySelector(".changed-file-folder")?.textContent ?? "",
      counts: el.querySelector(".changed-file-counts").textContent,
      icon: el.querySelector(".file-icon").innerHTML,
      iconColor: getComputedStyle(el.querySelector(".file-icon")).color,
      color: getComputedStyle(el.querySelector(".changed-file-name")).color,
      open: el.dataset.state === "open",
      openable: !el.querySelector(".changed-file-toggle").disabled,
      edit: !el.querySelector('button[aria-label="Edit file"]').disabled,
    })),
  );
  const row = (name) => rows.find((r) => r.name === name) ?? {};
  check(same(rows.map((r) => [r.name, r.folder]), [[".gitkeep", ""], ["app.ts", "src"], ["notes.txt", ""]]), "each changed file's row: its name, then its folder", rows);
  check(
    row("app.ts").icon !== row("notes.txt").icon && row("app.ts").iconColor === "rgb(73, 139, 167)" && row("notes.txt").iconColor === "rgb(191, 194, 193)" && row(".gitkeep").iconColor === "rgb(59, 75, 82)",
    "with VS Code's icon for it, in its color: TypeScript's blue, a plain file's grey, git's slate",
    rows.map((r) => [r.name, r.iconColor]),
  );
  // Green and red as the app has them, --added and --removed: since the user's call, Dec 23 ("the red and green colors we use
  // for +- are a bit too harsh? dont make too dim erither tho"), calmer than GitHub's.
  const tokens = await page.evaluate(() => Object.fromEntries(["--added", "--removed"].map((name) => {
    const probe = document.createElement("span");
    probe.style.color = `var(${name})`;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return [name, color];
  })));
  check(
    row("notes.txt").color === tokens["--added"] && row(".gitkeep").color === tokens["--removed"] && row("app.ts").color === "rgb(27, 26, 24)",
    "a new file's name green, a deleted one's red, a changed one's as text",
    { tokens, rows: rows.map((r) => [r.name, r.type, r.color]) },
  );
  check(row("app.ts").counts === "+2−1" && row("notes.txt").counts === "+1" && row(".gitkeep").counts === "", "with only the counts it has", rows.map((r) => r.counts));
  check(!row(".gitkeep").openable && !row(".gitkeep").open && !row(".gitkeep").edit && row("app.ts").open && row("app.ts").edit, "an empty file deleted has nothing to open, and no file to edit", rows);
  const syntax = await page.evaluate(() => ({
    keyword: getComputedStyle(document.querySelector(".changes .diff-code .tok-keyword")).color,
    bar: getComputedStyle(document.querySelector(".changes .diff-gutter-insert")).boxShadow,
  }));
  check(syntax.keyword === "rgb(207, 34, 46)" && syntax.bar.includes(tokens["--added"]), "its lines in syntax colors, as in the editor, with a bar of green by each one added", { ...syntax, added: tokens["--added"] });
  const highlighted = await changed.locator(".diff-code").evaluate((cell) => ({
    text: cell.textContent,
    definition: cell.querySelector(".tok-definition")?.textContent,
    comment: cell.querySelector(".tok-comment")?.textContent,
    plainSpans: cell.querySelectorAll(".tok-operator, .tok-punctuation").length,
  }));
  check(
    highlighted.text === "export const port = 3000; // the port, changed by the agent" && highlighted.definition === "port" &&
      highlighted.comment === "// the port, changed by the agent" && highlighted.plainSpans === 0,
    "the diff keeps the exact code and styled names and comments without wrapping unstyled punctuation",
    highlighted,
  );
  await shot("changes");
  // ⋯: the file's menu, Edit file first.
  const appRow = page.locator(".changes .changed-file", { has: page.locator(".changed-file-name", { hasText: /^app\.ts$/ }) });
  await appRow.locator('button[aria-label="More"]').click();
  check(same(await menuItems(), ["Edit file", ...FILE_MENU]), "a file's ⋯: Edit file, then Open in and its path", await menuItems());
  await page.keyboard.press("Escape");
  await until(async () => (await page.locator(".menu").count()) === 0, 2000);
  const gitkeepRow = page.locator(".changes .changed-file", { has: page.locator(".changed-file-name", { hasText: /^\.gitkeep$/ }) });
  await gitkeepRow.locator('button[aria-label="More"]').click();
  check(same(await menuItems(), ["Copy path", "Copy relative path"]), "a deleted file's: only its path", await menuItems());
  await page.keyboard.press("Escape");
  await until(async () => (await page.locator(".menu").count()) === 0, 2000);
  // ↗ edits it in Files.
  await page.locator(".changes .changed-file", { has: page.locator(".changed-file-name", { hasText: /^notes\.txt$/ }) }).locator('button[aria-label="Edit file"]').click();
  await until(async () => (await shownSideTab()) === "Files" && (await fileTabs()).includes("notes.txt *"));
  check((await shownSideTab()) === "Files" && (await fileTabs()).includes("notes.txt *"), "a file's ↗ opens it in Files", await fileTabs());
  await page.locator(".side-tabs .side-tab", { hasText: "Changes" }).locator(".side-tab-main").click();
  await changed.waitFor({ timeout: 10000 });

  // ---- right-clicking a changed line edits its file there
  await changed.click({ button: "right" });
  await page.getByRole("menu").waitFor();
  check(same(await menuItems(), ["Edit file", ...FILE_MENU]), "right-clicking in Changes offers Edit file, and the file's menu", await menuItems());
  await page.getByRole("menuitem", { name: /Edit file/ }).click();
  await until(async () => (await shownSideTab()) === "Files");
  const marked = page.locator(".code-editor .cm-marked-line");
  await marked.waitFor({ timeout: 5000 });
  check((await shownSideTab()) === "Files" && (await marked.innerText()).includes("changed by the agent"), "which opens it in Files, at that line", await marked.innerText().catch(() => null));
  await shot("edit-from-changes");

  // ---- Changes' bar, over them, all of the column's width theirs (no list beside them): which changes show (All changes,
  // its worktree's since it was made, at first; Uncommitted; a commit's), its files (one picked, it's gone to), and the lines
  // all told at its right
  fs.writeFileSync(path.join(FEATURE, "big.txt"), `${Array.from({ length: 300 }, (_, i) => `line ${i + 1}`).join("\n")}\n`);
  await page.locator(".side-tabs .side-tab", { hasText: "Changes" }).locator(".side-tab-main").click();
  // Each file has its place there, drawn or not (only those near the view are: near.tsx).
  const listed = () => page.locator(".changes [data-path]").evaluateAll((els) => els.map((el) => el.dataset.path.split("/").pop()));
  await until(async () => (await listed()).length === 4, 8000);
  /** A picker in Changes' bar opened: its entries ("name *" picked, "(off)", "· detail"), "[heading]", "—"; shut again. */
  const menuOf = async (label) => {
    await page.locator(`.side .review-bar button[aria-label="${label}"]`).click();
    await page.locator(".menu").waitFor();
    const got = await page.locator(".menu").evaluate((m) =>
      [...m.children].map((el) =>
        el.classList.contains("menu-label") ? `[${el.textContent}]` : el.classList.contains("menu-separator") ? "—" : `${el.querySelector(".label")?.textContent}${el.dataset.checked !== undefined ? " *" : ""}${el.dataset.disabled !== undefined ? " (off)" : ""}${el.querySelector(".menu-value") ? ` · ${el.querySelector(".menu-value").textContent}` : ""}`,
      ),
    );
    await page.keyboard.press("Escape");
    await page.locator(".menu").waitFor({ state: "detached" });
    return got;
  };
  const pick = async (label, name) => {
    await page.locator(`.side .review-bar button[aria-label="${label}"]`).click();
    await page.locator(".menu .menu-item", { hasText: name }).first().click();
    await page.locator(".menu").waitFor({ state: "detached" });
  };
  const scopes = async () => (await menuOf("Changes shown")).filter((e) => !e.startsWith("[") && e !== "—" && !e.startsWith("No pull requests")).map((e) => e.replace(/ · .*$/, ""));
  const bar = await page.locator(".side .review-bar").evaluate((b) => ({
    pickers: [...b.querySelectorAll(".pill-label")].map((l) => l.textContent),
    totals: b.querySelector(".review-totals")?.textContent.replace(/\s+/g, " "),
    beside: document.querySelectorAll(".side .review-list, .side .review-file, .side .split-handle-row").length,
    wide: Math.round(document.querySelector(".side .changes").getBoundingClientRect().width) === Math.round(document.querySelector(".side .review").getBoundingClientRect().width),
  }));
  check(
    same(bar.pickers, ["All changes", "4 files"]) && /^(\+[1-9]\d*( −[1-9]\d*)?|−[1-9]\d*)$/.test(bar.totals ?? "") && bar.beside === 0 && bar.wide,
    "Changes: a bar over them (All changes, 4 files, the lines all told at its right), nothing beside them, their width the column's",
    bar,
  );
  const files = await menuOf("Files");
  check(same(files.map((f) => f.replace(/ · .*$/, "")), await listed()) && same(await listed(), [".gitkeep", "app.ts", "big.txt", "notes.txt"]), "its files' picker lists the files changed, as below, each with its folder and lines", files);
  // A file deep in folders: the picker never wider than it (never scrolled sideways); its folder cut short first, at its
  // start (the folder it's in shows), its name and its lines whole (docs/design.md, Menu).
  const DEEP = path.join(FEATURE, "deep", "AppStore", "screenshots", "iphone-duo-inner", "landscape", "dark-mode", "full-size");
  fs.mkdirSync(DEEP, { recursive: true });
  fs.writeFileSync(path.join(DEEP, "shot-01.txt"), "deep\n");
  await until(async () => (await listed()).includes("shot-01.txt"), 8000);
  await page.locator('.side .review-bar button[aria-label="Files"]').click();
  await page.locator(".menu").waitFor();
  const deepEntry = await page.locator(".menu").evaluate((m) => {
    const row = [...m.querySelectorAll(".menu-item")].find((el) => el.querySelector(".label")?.textContent === "shot-01.txt");
    const at = (el) => el.getBoundingClientRect();
    const [label, folder, lines] = [row.querySelector(".label"), row.querySelector(".review-bar-folder"), row.querySelector(".review-bar-lines")];
    const text = folder.querySelector("bdi").firstChild;
    const range = document.createRange();
    range.setStart(text, text.length - 1);
    range.setEnd(text, text.length);
    const last = range.getBoundingClientRect();
    return {
      sideways: m.scrollWidth - m.clientWidth,
      wider: [...m.querySelectorAll(".menu-item")].filter((el) => el.scrollWidth > el.clientWidth + 1).length,
      // Its words' own width, not its box's rounded: cut by a hair, an ellipsis shows.
      name: (() => {
        const words = document.createRange();
        words.selectNodeContents(label);
        return words.getBoundingClientRect().width <= at(label).width + 0.01;
      })(),
      folderCut: folder.scrollWidth > folder.clientWidth,
      folderEnd: last.right <= at(folder).right + 0.5 && last.left >= at(folder).left - 0.5,
      // A side with none left out (docs/design.md, Line counts): its +1 alone, ending at the entry's right as a pair would.
      lines: at(lines).right <= at(row).right + 0.5 && lines.textContent.replace(/\s+/g, " ") === "+1",
    };
  });
  await shot("files-deep");
  await page.keyboard.press("Escape");
  await page.locator(".menu").waitFor({ state: "detached" });
  fs.rmSync(path.join(FEATURE, "deep"), { recursive: true, force: true });
  await until(async () => !(await listed()).includes("shot-01.txt"), 8000);
  check(
    same(deepEntry, { sideways: 0, wider: 0, name: true, folderCut: true, folderEnd: true, lines: true }),
    "a file deep in folders: the files' picker never scrolls sideways, nothing in it wider than it; its folder cut short at its start (the folder it's in shows), its name and lines whole",
    deepEntry,
  );
  check(same(await scopes(), ["All changes *", "Uncommitted", "This turn (off)"]), "which changes show: all since it was made at first, or those not committed (since the latest commit); This turn off, none having changed files; no commits yet", await scopes());
  // Picking a file goes to its lines, opening them (the last can only go as far as the end).
  const bigRow = page.locator(".changes .changed-file", { has: page.locator(".changed-file-name", { hasText: /^big\.txt$/ }) });
  await bigRow.locator(".changed-file-toggle").click();
  await page.locator(".changes").evaluate((el) => (el.scrollTop = 0));
  check((await bigRow.getAttribute("data-state")) === "closed", "a file closed by hand stays closed");
  await pick("Files", "big.txt");
  const placed = await until(
    () =>
      page.evaluate(() => {
        const scroller = document.querySelector(".changes");
        const big = [...scroller.querySelectorAll(".changed-file")].find((el) => el.querySelector(".changed-file-name").textContent === "big.txt");
        return scroller.scrollTop > 0 && Math.abs(big.getBoundingClientRect().top - scroller.getBoundingClientRect().top) <= 2 && big.dataset.state === "open";
      }),
    3000,
  );
  check(placed, "picking one in the files' picker goes to it, at the top, and opens it");
  // Its 300 lines, in tables of 50, drawn as they come near the view: scrolled through, every line's there, in order, none
  // twice, the tables' columns lined up, and the view never blank.
  const pieces = await bigRow.evaluate(async (el) => {
    const scroller = document.querySelector(".changes");
    const lines = new Map();
    const lefts = new Set();
    let [most, blank] = [0, 0];
    for (let y = 0; y <= el.offsetHeight; y += 400) {
      scroller.scrollTop = el.offsetTop + y;
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const view = scroller.getBoundingClientRect();
      const tables = [...el.querySelectorAll("table.diff")];
      most = Math.max(most, ...tables.map((table) => table.querySelectorAll("tr.diff-line").length));
      for (const table of tables) lefts.add([...table.querySelector("tr.diff-line").children].map((td) => Math.round(td.getBoundingClientRect().left)).join());
      for (const row of el.querySelectorAll("tr.diff-line")) lines.set(row.children[1].textContent, row.querySelector(".diff-code").textContent);
      for (const room of el.querySelectorAll("[data-room]")) {
        const at = room.getBoundingClientRect();
        if (Math.min(at.bottom, view.bottom) - Math.max(at.top, view.top) > 1) blank++;
      }
    }
    return { most, blank, lefts: lefts.size, decorations: el.querySelectorAll(".diff-decoration").length, lines: [...lines].sort(([a], [b]) => a - b).map(([, text]) => text) };
  });
  check(
    pieces.most === 50 && pieces.blank === 0 && pieces.lefts === 1 && pieces.decorations === 0 && same(pieces.lines, Array.from({ length: 300 }, (_, i) => `line ${i + 1}`)),
    "a long file's lines, scrolled through, in tables of 50: every one, in order, their columns lined up, no @@ line between them, the view never blank",
    { ...pieces, lines: pieces.lines.length },
  );
  await pick("Files", "big.txt");
  // Folded with its header stuck at the top (its lines scrolled past under it): the view stays on it, its header where it
  // was, not left as far down as it was, in some file after it.
  await page.locator(".changes").evaluate((el) => (el.scrollTop += 1500));
  await sleep(200);
  const stuckAt = await bigRow.evaluate((el) => Math.round(el.querySelector(".changed-file-header").getBoundingClientRect().top - document.querySelector(".changes").getBoundingClientRect().top));
  await bigRow.locator(".changed-file-toggle").click();
  await sleep(200);
  const kept = await bigRow.evaluate((el) => {
    const scroller = document.querySelector(".changes");
    const view = scroller.getBoundingClientRect();
    const atEnd = Math.abs(scroller.scrollTop + scroller.clientHeight - scroller.scrollHeight) <= 1;
    return { state: el.dataset.state, top: Math.round(el.getBoundingClientRect().top - view.top), atEnd, height: Math.round(view.height) };
  });
  // At the top, or (too near the end for that: big.txt's next to last) as near as the list goes, its header in view.
  const stayed = Math.abs(kept.top) <= 1 || (kept.atEnd && kept.top > 0 && kept.top < kept.height - 28);
  check(stuckAt === 0 && kept.state === "closed" && stayed, "a long file folded from its header stuck at the top: the view stays on it, its header in view", { stuckAt, ...kept });
  await bigRow.locator(".changed-file-toggle").click();
  await page.locator(".changes").evaluate((el) => (el.scrollTop = 0));
  // Clicked, then pointed away: its ↗ and ⋯ go with the pointer (a click leaves nothing showing as if it were still pointed at).
  await page.mouse.move(0, 0);
  await sleep(250);
  const lingering = await bigRow.locator(".changed-file-header .row-button").evaluateAll((els) => els.map((el) => getComputedStyle(el).opacity));
  check(lingering.length > 0 && lingering.every((o) => o === "0"), "a file's row clicked, then pointed away from: its ↗ and ⋯ don't stay", lingering);
  await shot("changes-list");
  // A commit: listed; all the changes (shown) still since main, its too; those not committed, only what's left.
  git(FEATURE, "add", "src/app.ts", ".gitkeep");
  git(FEATURE, "commit", "-qm", "Port from the editor");
  await until(async () => (await scopes()).includes("Port from the editor"), 8000);
  const scopeEntries = await menuOf("Changes shown");
  check(
    same(await scopes(), ["All changes *", "Uncommitted", "This turn (off)", "Port from the editor"]) && scopeEntries.includes("[Commits]") && scopeEntries.indexOf("[Pull requests]") < scopeEntries.indexOf("[Commits]"),
    "the branch's commit is listed, under Commits, after its pull requests (they're on top)",
    scopeEntries,
  );
  const commitDetail = scopeEntries.find((e) => e.startsWith("Port from the editor"))?.replace(/^.* · (?=[0-9a-f]{7})/, "");
  check(/^[0-9a-f]{7} · (just now|\dm ago)$/.test(commitDetail ?? ""), "with its short hash and when (not its author: the branch's are the user's own)", commitDetail);
  await until(async () => same(await listed(), [".gitkeep", "app.ts", "big.txt", "notes.txt"]), 5000);
  check(same(await listed(), [".gitkeep", "app.ts", "big.txt", "notes.txt"]), "All changes, as shown: still those since main, the commit's too", await listed());
  await pick("Changes shown", "Uncommitted");
  await until(async () => same(await listed(), ["big.txt", "notes.txt"]), 5000);
  check(same(await listed(), ["big.txt", "notes.txt"]) && same(await scopes(), ["All changes", "Uncommitted *", "This turn (off)", "Port from the editor"]), "Uncommitted: only what's not committed since", await listed());
  await pick("Changes shown", "Port from the editor");
  await until(async () => same(await listed(), [".gitkeep", "app.ts"]), 5000);
  check(same(await listed(), [".gitkeep", "app.ts"]) && (await page.locator('.side .review-bar button[aria-label="Changes shown"] .pill-label').textContent()) === "Port from the editor", "a commit: only its own changes, its subject on the picker", await listed());

  // ---- the project's row in the sidebar opens its Kanban, the project's row the selected one; a new chat in the worktree
  // shown is its box's Worktree picker away, the project's row still the selected one
  await projectRow.locator(".row-main").click();
  await page.locator(".kanban").waitFor({ timeout: 5000 });
  const newAt = () =>
    page.evaluate(() => ({ worktree: document.querySelector('button[aria-label="Worktree"]')?.textContent?.trim(), selected: document.querySelector(".tree .row.selected .label")?.textContent }));
  const kanban = { title: await page.locator(".kanban .board-title").textContent(), ...(await newAt()) };
  check(same(kanban, { title: "demo", worktree: "main", selected: "demo" }), "the project's row opens its Kanban, to start a task in a new worktree (off main)", kanban);
  await page.click('.kanban .new-chat button[aria-label="Worktree"]');
  await page.getByRole("option", { name: "feature", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.kanban .new-chat button[aria-label="Worktree"]')?.textContent.includes("feature"), null, { timeout: 5000 });
  const newIn = { ...(await newAt()), kanban: await page.locator(".kanban").count() };
  check(same(newIn, { worktree: "feature", selected: "demo", kanban: 1 }), "picked in its box, the worktree shown: the box starts a chat there, the Kanban still shown, its project's row still selected", newIn);

  check(logs.length === 0, "no errors or warnings in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
