// No frame shows a passing state: around the interactions that once did, each frame and each change to
// the page is recorded, and anything between the state before and the state after fails. A project's row
// dropped in the sidebar goes straight to its place; a renamed row (a project's in the sidebar, a task's on your
// page, a chat in no project's too) never shows its old name again; a new
// project's name stays until its row takes its place; a task archived from its row's menu on your page goes with
// the menu; a chat
// sent from the Kanban's box shows at once, whole, its reply started, nothing between; a
// reply streaming in keeps the chat at its bottom in every frame; questions scroll with the chat and
// disappear as soon as they're answered, their answers in their calls' place in that frame; the changes and a file open
// colored, the files' tree drawn, from their first frame, each tab
// straight from the one before; a file opened replaces the last one at once.
// Usage: node e2e/flicker-sweep.js
const { _electron: electron } = require("playwright-core");
const { RETINA } = require("./lib/retina");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { openPerson } = require("./lib/open");
const { TMP } = require("./lib/scratch");
const { askDeleteProject, closeSettingsAfterProject } = require("./lib/projectSettings");
const WORK = path.join(TMP, "flicker-sweep");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}

/** The New tab's choices shown (all at once: nothing's folded), Changes, Files, Terminal, PR and CI among them. */
async function openByHand(page) {
  // Every choice shows at once (nothing folded): there once the New tab is.
  await page.locator(".side-body .side-new-option").first().waitFor();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** What the chats in no project go by: their row in the sidebar, their Kanban's title. */
const NONE = "No project";

// ---- scratch repos: "demo" with two tasks, and two more projects
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [DATA, BIN, HOME, REPO, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
// A stand-in GitHub CLI: nothing to say, but a new project's repository made (a bare one, here) for it to push to.
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/bin/sh\nif [ "$1 $2" = "repo create" ]; then git init -q --bare "${WORK}/remotes/$3.git" && git remote add origin "${WORK}/remotes/$3.git"; exit; fi\necho '[]'\n`,
  { mode: 0o755 },
);
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" });
const repo = (dir) => {
  fs.mkdirSync(path.join(dir, "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "README.md"), "# Demo\nhello\n");
  for (let i = 0; i < 3; i++) fs.writeFileSync(path.join(dir, "src", `file${i}.ts`), `export const x${i} = ${i};\n`.repeat(30));
  git(dir, "init", "-qb", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "init");
};
repo(REPO);
const worktrees = {
  feature: path.join(WORK, "demo-feature"),
  // Where Void makes worktrees (in HOME's .void/worktrees): its own, so it can be archived.
  other: path.join(HOME, ".void", "worktrees", "demo", "demo-other"),
};
for (const [name, dir] of Object.entries(worktrees)) git(REPO, "worktree", "add", "-qb", name, dir);
// Changes to show: a file of code and a Markdown one.
fs.writeFileSync(path.join(worktrees.feature, "README.md"), "# Demo\nhello there\n");
fs.writeFileSync(path.join(worktrees.feature, "src", "file0.ts"), "export const x0 = 10;\n".repeat(3));
const projects = [{ id: "p-demo", name: "demo", path: REPO }];
for (const name of ["alpha", "beta"]) {
  repo(path.join(WORK, name));
  projects.push({ id: `p-${name}`, name, path: path.join(WORK, name) });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify(projects));
const chat = (title, worktree, minutesAgo, messages, projectId = "p-demo") => {
  const id = randomUUID();
  const at = Date.now() - minutesAgo * 60_000;
  const name = worktree ? path.basename(worktree).replace("demo-", "") : "";
  fs.writeFileSync(path.join(DATA, "threads", `${id}.json`), JSON.stringify({ id, projectId, worktreePath: worktree, worktreeLabel: name, title, createdAt: at, updatedAt: at, readAt: Date.now(), messages }));
};
const said = (text, reply) => [
  { id: randomUUID(), role: "user", text, createdAt: 1 },
  { id: randomUUID(), role: "assistant", text: reply, createdAt: 2 },
];
chat("Plan the API", worktrees.feature, 30, said("Plan the API", "Here's the plan."));
chat("Fix the tests", worktrees.feature, 20, said("Fix the tests", "Done: the tests pass."));
chat("Other work", worktrees.other, 10, said("Other work", "Here it is."));
// A chat in no project: a task on their Kanban, which their row in the sidebar (NONE) opens.
chat("A loose idea", null, 5, said("A loose idea", "Noted."), null);

// In the page from its start: each frame (after the app's own rAF callbacks), and each change to the
// page, `digest`'s value, kept when it changes. window.__watch.start(digest), then .stop() for the values.
const RECORDER = `(() => {
  const raf = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  let digest = null, log = null, frame = 0, sampler = null;
  const sample = (kind) => {
    if (!log) return;
    let v;
    try { v = JSON.stringify(digest()); } catch (e) { v = "error: " + e.message; }
    if (log.at(-1)?.v !== v) log.push({ kind, frame, v });
  };
  const arm = () => {
    if (sampler !== null) cancel(sampler);
    sampler = raf(() => { sampler = null; if (!log) return; frame++; sample("frame"); arm(); });
  };
  window.requestAnimationFrame = (cb) => { const id = raf(cb); if (log) arm(); return id; };
  new MutationObserver(() => sample("dom")).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.__watch = {
    start(fn) { digest = fn; log = []; frame = 0; sample("start"); arm(); },
    stop() { sample("end"); const out = log; log = null; return out.map((s) => ({ ...s, v: JSON.parse(s.v) })); },
  };
})();`;

(async () => {
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: Object.fromEntries(
      Object.entries({ ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA }).filter(
        ([key]) => !["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"].includes(key),
      ),
    ),
    timeout: 30000,
  });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 800));
  const logs = [];
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // The recorder goes in before the app's own scripts.
  await app.context().addInitScript(RECORDER);
  await page.reload();
  await page.waitForSelector(".sidebar .row");
  await page.emulateMedia({ colorScheme: null });
  await page.locator(".composer-footer .pill[aria-label=Model]").waitFor();

  /** Records `digest` (a function of the page's alone) while `act` runs and for `settle` ms after; the distinct values in order. */
  const watch = async (digest, act, settle = 900) => {
    await page.evaluate(`window.__watch.start(${digest})`);
    await sleep(120);
    await act();
    await sleep(settle);
    return page.evaluate(() => window.__watch.stop());
  };
  const values = (log) => log.map((s) => s.v);
  /** A row in the sidebar by its name: a project's (the chats in no project's too, NONE). */
  const row = (label) => page.locator(".sidebar .row", { has: page.locator(`.label:text-is("${label}")`) }).first();
  const menuItem = (text) => page.locator(`[role=menu] [role=menuitem]:has-text("${text}")`).first();
  /** The ⋯ menu of a row: a project's in the sidebar, or a task's on your page. */
  const more = async (target) => {
    await target.hover();
    await target.locator(".row-buttons button[aria-label=More]").click();
  };
  /** A project's Kanban (the chats in no project's too, NONE's), from its row in the sidebar. */
  const kanban = async (name) => {
    await row(name).locator(".row-main").click();
    await page.waitForFunction((title) => document.querySelector(".kanban .board-title")?.textContent === title, name === NONE ? name : `${name}`);
  };
  /** Your page in a project (or in none), from your card on its Kanban: a task's row there, by its title (its first chat's). */
  const tasksIn = async (name) => {
    await kanban(name);
    return openPerson(page);
  };
  /** Once the reply going in the chat shown has ended, here and in the main process. */
  const replied = async () => {
    await page.locator('.thread-composer button[aria-label="Send"]').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => window.api.getState().then((s) => s.replying.length === 0), null, { timeout: 20000 });
    await sleep(300);
  };
  const center = async (locator) => {
    const b = await locator.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  // ---- dropping a project's row: it goes straight to its new place, nothing moving back toward where it was
  /** The sidebar's rows under Plugins (the projects, then the chats in no project's), as label@top, in the order shown. */
  const rows = () =>
    [...document.querySelectorAll(".tree .group")].flatMap((g) => {
      const r = g.querySelector(":scope > .row");
      const label = r?.querySelector(".label")?.textContent;
      return label ? [`${label}@${Math.round(r.getBoundingClientRect().top)}`] : [];
    });
  const drop = async (what, from, to) => {
    const labels = (list) => list.map((r) => r.split("@")[0]);
    const before = labels(await page.evaluate(`(${rows})()`));
    const moved = await from.locator(".label").first().textContent();
    const onto = await to.locator(".label").first().textContent();
    // Where it lands: in the target's place, as dnd-kit's sorting puts it.
    const expected = [...before];
    expected.splice(expected.indexOf(moved), 1);
    expected.splice(before.indexOf(onto), 0, moved);
    const a = await center(from);
    const b = await center(to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(a.x, a.y + ((b.y - a.y) * i) / 10 + (b.y > a.y ? 4 : -4));
      await sleep(20);
    }
    await sleep(400);
    const log = await watch(rows, () => page.mouse.up());
    const seen = values(log);
    // While dragged, then dropped: two states, the second in the new order.
    check(seen.length === 2 && JSON.stringify(labels(seen[1])) === JSON.stringify(expected), `${what}: dropped straight into its place`, { expected, seen });
  };
  await drop("a project dropped down", row("alpha"), row("beta"));
  await drop("a project dropped up", row("beta"), row("demo"));

  // ---- renaming rows: once the name's typed, the row shows the new one, never the old one again: a project's in the sidebar, a
  // task's on your page, a chat in no project's too
  /** Once a name's input has the focus (a frame after it shows), its text selected. */
  const typing = () => page.waitForFunction(() => document.activeElement?.matches(".row-input") && document.activeElement.selectionEnd === document.activeElement.value.length);
  const renamed = async (what, label, open, name) => {
    await open();
    await typing();
    await page.keyboard.type(name);
    const log = await watch(
      () => ({
        input: !!document.querySelector(".tree .row-input, .person-page .row-input"),
        labels: [...document.querySelectorAll(".tree .row .label, .person-page .task-row .label")].map((l) => l.textContent),
      }),
      async () => {
        await page.keyboard.press("Enter");
        await page.locator(".tree .row-input, .person-page .row-input").waitFor({ state: "detached", timeout: 15000 });
      },
    );
    const after = values(log).filter((v) => !v.input);
    check(after.length > 0 && after.every((v) => v.labels.includes(name) && !v.labels.includes(label)), `${what}: the row's old name doesn't show again`, values(log));
  };
  await renamed("a project renamed", "demo", async () => {
    await more(row("demo"));
    await menuItem("Rename").click();
  }, "demo2");
  await renamed("a task renamed, on your page: its chat, as its row's named", "Other work", async () => {
    await more((await tasksIn("demo2"))("Other work"));
    await menuItem("Rename").click();
  }, "Other things");
  await renamed("a chat in no project renamed, on your page there", "A loose idea", async () => {
    await (await tasksIn(NONE))("A loose idea").click({ button: "right" });
    await menuItem("Rename").click();
  }, "A looser idea");

  // ---- a new project (New project, at the sidebar's top): its name stays until its row takes its place
  await page.locator('.sidebar-head button[aria-label="New project"]').click();
  await menuItem("New folder").click();
  await typing();
  await page.keyboard.type("fresh");
  {
    const log = await watch(
      () => ({ input: !!document.querySelector(".tree .row-input"), row: [...document.querySelectorAll(".tree .row .label")].some((l) => l.textContent === "fresh") }),
      async () => {
        await page.keyboard.press("Enter");
        await page.locator('.tree .row .label:text-is("fresh")').waitFor({ timeout: 15000 });
      },
    );
    check(values(log).every((v) => v.input || v.row) && values(log).at(-1).row, "a new project's name stays until its row takes its place", values(log));
  }
  // Deleting the project shown goes straight to the first project's board.
  await more(row("fresh"));
  await menuItem("Delete project…").click();
  await askDeleteProject(page, "fresh");
  {
    const first = await page.locator(".tree .row .label").first().textContent();
    const log = await watch(
      // The Kanban shown, by its title ("…"), its project's name.
      () => document.querySelector(".kanban .board-title")?.textContent.replace(/^Project /, "") ?? null,
      async () => {
        await page.getByRole("alertdialog").getByRole("button", { name: "Delete project" }).click();
        await page.locator('.tree .row .label:text-is("fresh")').waitFor({ state: "detached", timeout: 15000 });
      },
    );
    check(JSON.stringify(values(log)) === JSON.stringify(["fresh", first]), "removing the project shown goes straight to the first project's Kanban", values(log));
    await closeSettingsAfterProject(page);
  }

  // ---- archiving a task, from its row's menu on your page: its row goes with its menu
  const taskRow = await tasksIn("demo2");
  await sleep(500);
  await taskRow("Other things").click({ button: "right" });
  {
    const log = await watch(
      () => ({ menu: !!document.querySelector("[role=menu]"), row: !!document.querySelector('.person-page .task-row[data-title="Other things"]') }),
      () => menuItem("Archive").click(),
    );
    check(values(log).every((v) => v.menu || !v.row) && !values(log).at(-1).row, "an archived task's row goes with its menu", values(log));
  }

  // ---- sending from the Kanban's box, a worktree picked in it (the Kanban staying): the chat shows with its reply started, its
  // activity line staying put until text arrives, then below it as it streams, till the reply's done
  await kanban("demo2");
  await page.click(".kanban .composer-footer .pill[aria-label=Worktree]");
  await page.locator('[role=option]:has-text("feature")').click();
  await page.fill(".new-chat .composer textarea", "Make the first page");
  {
    const log = await watch(
      () => {
        const thread = document.querySelector(".thread");
        const activity = document.querySelector(".thread .messages:not([hidden]) .reply-pending");
        return {
          page: !!document.querySelector(".new-chat"),
          thread: !!thread,
          stop: !!document.querySelector('.thread-composer button[aria-label="Stop"]'),
          thinking: activity ? Math.round(activity.getBoundingClientRect().top) : null,
          text: !!document.querySelector(".thread .reply .markdown"),
        };
      },
      () => page.press(".new-chat .composer textarea", "Enter"),
      2500,
    );
    const shown = values(log).filter((v) => v.thread);
    const positions = new Set(shown.filter((v) => !v.text).map((v) => v.thinking));
    // The page, then the chat, at once, as it's made: one at a time, never none (nothing drawn between them), and never
    // the page again.
    const one = (v) => [v.page, v.thread].filter(Boolean).length === 1;
    const which = values(log).map((v) => (v.page ? "page" : "chat"));
    const order = which.filter((w, i) => w !== which[i - 1]).join(" ");
    check(values(log).every(one) && order === "page chat", "a chat sent from the Kanban's box shows the chat at once, nothing between", values(log).map((v) => ({ page: v.page, thread: v.thread })));
    check(shown.length > 0 && shown[0].stop && shown[0].thinking !== null, "a chat sent from the Kanban's box shows with its reply started", shown.slice(0, 3));
    check(positions.size === 1 && shown.some((v) => v.text && v.stop) && shown.every((v) => v.stop === (v.thinking !== null)), "the activity line stays put until text arrives, then stays under it as it streams, till the reply's done", values(log));
  }
  await replied();

  // ---- a reply streaming in: at the bottom in every frame, as the chat grows
  {
    await page.evaluate(() => {
      const scroll = document.querySelector(".thread .messages");
      // Made after the app's own: it sees each growth once they've all handled it, as the frame will show it.
      window.__gaps = [];
      window.__late = new ResizeObserver(() => window.__gaps.push(Math.round(scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop)));
      window.__late.observe(document.querySelector(".thread .messages-inner"));
    });
    await page.fill(".thread-composer textarea", "And the second page, a longer one");
    await page.press(".thread-composer textarea", "Enter");
    await page.locator('.thread-composer button[aria-label="Stop"]').waitFor();
    await replied();
    const gaps = await page.evaluate(() => {
      window.__late.disconnect();
      return window.__gaps;
    });
    const overflowing = await page.evaluate(() => document.querySelector(".thread .messages").scrollHeight > document.querySelector(".thread .messages").clientHeight);
    check(overflowing && gaps.length > 5 && gaps.every((g) => g <= 2), "a reply streaming in keeps the chat at its bottom in every frame", gaps);
  }

  // ---- a question answered: its card goes straight to its line
  const questions = { questions: [{ question: "Which database should we use?", header: "Database", options: [{ label: "Postgres" }, { label: "SQLite" }] }] };
  await page.fill(".thread-composer textarea", `/tool ask_user_options ${JSON.stringify(questions)}`);
  await page.press(".thread-composer textarea", "Enter");
  const question = page.locator(".messages:not([hidden]) .messages-inner > .asks:last-child");
  const sqlite = question.locator(".question-option", { hasText: "SQLite" });
  await sqlite.waitFor({ timeout: 15000 });
  await sqlite.click();
  const scrolled = await question.evaluate(async (card) => {
    const pane = card.closest(".messages");
    const composer = card.closest(".thread").querySelector(".thread-composer");
    const top = composer.getBoundingClientRect().top;
    const bottom = pane.getBoundingClientRect().bottom;
    const visible = card.getBoundingClientRect().bottom <= bottom;
    pane.scrollTop = 0;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const away = card.getBoundingClientRect().top >= bottom;
    const fixed = composer.getBoundingClientRect().top === top;
    pane.scrollTop = pane.scrollHeight;
    return { visible, away, fixed };
  });
  check(scrolled.visible && scrolled.away && scrolled.fixed, "the question scrolls out of view with the chat while the input stays put", scrolled);
  // Still picked: its row darker, the box's one button Select, as it says once something's picked (Skip till then: the user's
  // call, Dec 22, "Done -> select").
  const select = question.getByRole("button", { name: "Select", exact: true });
  check((await sqlite.getAttribute("data-state")) === "checked" && (await select.count()) === 1, "the answer is still selected on return");
  {
    const log = await watch(
      () => ({
        asked: !!document.querySelector(".messages:not([hidden]) .messages-inner > .asks"),
        line: [...document.querySelectorAll(".thread .tool-call .tool-call-title")].some((t) => t.textContent.includes("Which database")),
        // Its answer, in a box of its own where it was asked, never the user's bubble (docs/design.md, Asks; the user's call,
        // Dec 22: "we want to make this into a special looking component not a user message").
        answer: [...document.querySelectorAll(".thread .answered-row")].some((row) => row.querySelector(".answered-question")?.textContent === "Which database should we use?" && row.querySelector(".answered-answer")?.textContent === "SQLite"),
      }),
      () => select.click(),
      2500,
    );
    const seen = values(log);
    check(
      JSON.stringify(seen) === JSON.stringify([{ asked: true, line: true, answer: false }, { asked: false, line: false, answer: true }]),
      "an answered question leaves the chat at once, for good; its answer in its call's line's place in that frame, never neither",
      seen,
    );
  }
  await replied();

  // ---- the column beside the chat: the changes colored, the files' tree drawn, files opened, from their first frame. Its
  // button opens it on a new tab.
  await page.click('button[aria-label="Side panel"]');
  await page.waitForFunction(() => document.querySelectorAll(".side .side-tab").length === 1 && !!document.querySelector(".side-body .side-new"));
  const sideView = () => {
    const code = [...document.querySelectorAll(".changes .diff-code")].find((c) => c.textContent.includes("export"));
    return {
      choices: !!document.querySelector(".side-body .side-new"),
      changes: code ? (code.querySelector("span[class*=tok-]") ? "colored" : "plain") : null,
      tree: document.querySelector(".files .file-tree") ? document.querySelectorAll(".files .file-node").length : null,
      editor: document.querySelector(".file-editor .cm-content")?.textContent.slice(0, 20) ?? null,
    };
  };
  {
    const tab = page.locator(".side-tab").first();
    await tab.locator(".side-tab-main").click();
    await openByHand(page);
    // Chosen once first, then closed (the column opened again on a new tab), so what it shows is read, as a pointer resting
    // on it would have it read: a choice waits for its read only 150 ms (Panes.tsx), this click comes at once, and a first
    // read on a loaded runner can take longer.
    const changes = page.locator('.side-new-option:has-text("Changes")');
    await changes.click();
    await page.locator(".changes .diff-code").first().waitFor({ timeout: 15000 });
    await page.locator('.side-tab[data-side-tab="changes"]').hover();
    await page.locator('.side-tab[data-side-tab="changes"] .side-tab-close').click();
    await page.locator(".side").waitFor({ state: "detached" });
    await page.click('button[aria-label="Side panel"]');
    await openByHand(page);
    const log = await watch(sideView, async () => {
      await changes.click();
      await page.locator(".changes .diff-code").first().waitFor({ timeout: 15000 });
    });
    // The new tab's choices, then the changes, colored: nothing between.
    check(values(log).every((v) => v.choices || v.changes === "colored") && values(log).at(-1).changes === "colored", "the changes show colored from their first frame", values(log));
  }
  await page.click('.side-tabs button[aria-label="New tab"]');
  await openByHand(page);
  await page.click('.side-new-option:has-text("Files")');
  await page.locator('.file-node[data-path="src"]').click();
  await page.locator('.file-node[data-path="src/file1.ts"]').click();
  await page.locator(".file-editor .cm-content").waitFor();
  await sleep(500);
  // Each tab, shown again, straight from the other: the files' tree with its file, or the changes colored; never neither, or a part.
  const filesWhole = (v) => v.tree > 0 && v.editor !== null && v.changes === null;
  const changesWhole = (v) => v.changes === "colored" && v.tree === null && v.editor === null;
  {
    const log = await watch(sideView, () => page.locator(".side-tab[data-side-tab=changes] .side-tab-main").click());
    check(values(log).every((v) => filesWhole(v) || changesWhole(v)) && changesWhole(values(log).at(-1)), "the changes show colored from their first frame, shown again", values(log));
  }
  {
    const log = await watch(sideView, () => page.locator(".side-tab[data-side-tab=files] .side-tab-main").click());
    check(values(log).every((v) => filesWhole(v) || changesWhole(v)) && filesWhole(values(log).at(-1)), "the Files tab shows its tree and its file from its first frame", values(log));
  }
  for (const file of ["src/file2.ts", "README.md"]) {
    const log = await watch(sideView, async () => {
      await page.locator(`.file-node[data-path="${file}"]`).click();
      await page.locator(`.file-tab.selected:has-text("${path.basename(file)}")`).waitFor({ timeout: 15000 });
    });
    check(values(log).every((v) => v.editor !== null) && values(log).length === 2, `opening ${file} replaces the file shown at once, never an empty editor`, values(log));
  }

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
