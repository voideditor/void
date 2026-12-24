// Alignment to the pixel, in light and dark. In the sidebar's rows (Plugins, the projects, the No project row, New
// project, Settings) icons sit on the middle of their name's lowercase letters, every name at one edge and every icon (a
// project's dot's place, kept empty) at another, and the buttons at a row's end are one size; the update row, first at the
// sidebar's bottom, a row's height, has its round button on the projects' + column, at their right. On the Kanban's task rows, a table's,
// where each is (a cloud or a laptop), next steps, who made it and its buttons sit on their name's lowercase letters too,
// its smaller words (why it waits, PR numbers, when) and line counts on its baseline, every row's columns at the same
// edges; each group's heading's caret and icon on its name's, as tall and wide as its rows, their group's tags under its name,
// their status at their right end.
// The title bar, the header's buttons under it, menus, tooltips, the Kanban box's suggestions, dialogs and Settings sit on
// whole pixels, their icons on their words' lowercase letters too; renaming in place keeps the name where it was.
// Text's lowercase middle: its baseline (a marker on it) less half the font's x-height (canvas).
// Usage: node e2e/align-sidebar.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { RETINA } = require("./lib/retina");
const { checkCrumbSpacing } = require("./lib/crumbs");
const { followProjectLink, closeSettingsAfterProject } = require("./lib/projectSettings");
const { openSession } = require("./lib/open");
const WORK = path.join(TMP, "align-sidebar");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const MAIN = path.join(WORK, "demo");
const TASK = path.join(WORK, "demo-task");
const API = path.join(WORK, "demo-api");
const UI = path.join(WORK, "demo-ui");
const FEATURE = path.join(WORK, "demo-feature");
const DIRTY = path.join(WORK, "demo-dirty");
const FRESH = path.join(WORK, "demo-fresh");
/** How far an icon's middle may be from its words' lowercase letters' middle, and other things that should line up. */
const NEAR = 0.5;

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1500)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

// ---- a project with a task, its two branches and their agents, worktrees with pull requests (their next step) and line counts
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, HOME, MAIN]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
for (const key of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "XDG_DATA_HOME", "XDG_CONFIG_HOME"]) delete env[key];
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString();
write(path.join(MAIN, "README.md"), "# Demo\nA line\nAnother line\n");
git(MAIN, "init", "-qb", "main");
git(MAIN, "add", ".");
git(MAIN, "commit", "-qm", "init");
git(MAIN, "remote", "add", "origin", "git@github.com:acme/demo.git");
git(MAIN, "worktree", "add", "-qb", "task", TASK);
write(path.join(TASK, "plan.md"), "# Plan\n");
git(TASK, "add", ".");
git(TASK, "commit", "-qm", "Plan");
// A branch with work its task hasn't taken in, and one with lines uncommitted.
git(MAIN, "worktree", "add", "-qb", "task-api", API, "task");
write(path.join(API, "api.ts"), "export {};\n");
git(API, "add", ".");
git(API, "commit", "-qm", "API");
git(MAIN, "worktree", "add", "-qb", "task-ui", UI, "task");
write(path.join(UI, "ui.ts"), Array.from({ length: 24 }, (_, i) => `export const a${i} = ${i};`).join("\n") + "\n");
write(path.join(UI, "README.md"), "# Demo\nA line\n");
git(MAIN, "worktree", "add", "-qb", "feature", FEATURE);
write(path.join(FEATURE, "port.ts"), "export const port = 3000;\n");
git(FEATURE, "add", ".");
git(FEATURE, "commit", "-qm", "Port");
git(MAIN, "worktree", "add", "-qb", "dirty", DIRTY);
write(path.join(DIRTY, "big.txt"), Array.from({ length: 1240 }, (_, i) => `line ${i}`).join("\n") + "\n");
write(path.join(DIRTY, "README.md"), "# Demo\n");
git(MAIN, "worktree", "add", "-qb", "fresh", FRESH);
write(path.join(FRESH, "notes.md"), "fresh work\n");
git(FRESH, "add", ".");
git(FRESH, "commit", "-qm", "Fresh");

// Pull requests from a fake gh, made after the worktrees so they count as theirs: two on feature, a draft on task-ui.
const later = new Date(Date.now() + 1000_000).toISOString();
const pr = (number, headRefName, state, title, isDraft = false) => ({
  number,
  title,
  url: `https://github.com/acme/demo/pull/${number}`,
  state,
  isDraft,
  author: { login: "octo" },
  headRefName,
  createdAt: later,
  isCrossRepository: false,
});
write(path.join(WORK, "gh.json"), JSON.stringify([pr(7, "feature", "OPEN", "Read the port from the environment"), pr(4, "feature", "MERGED", "An earlier change"), pr(8, "task-ui", "OPEN", "UI polish", true)]));
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "pr" && args[1] === "list") process.stdout.write(require("fs").readFileSync(${JSON.stringify(path.join(WORK, "gh.json"))}, "utf8"));
// Signed in, so the app opens rather than its page to sign in on.
else if (args[0] === "auth" && args[1] === "token") process.stdout.write("gho_standin\\n");
else { process.stderr.write("not faked\\n"); process.exit(1); }
`,
  { mode: 0o755 },
);
// A small models.dev catalog (--mock-ai never fetches one): providers to connect, one with several ways of signing in.
const model = (name) => ({ name, tool_call: true });
write(
  path.join(WORK, "api.json"),
  JSON.stringify({
    anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-sonnet-5-5": model("Claude Sonnet 5.5") } },
    openai: { id: "openai", name: "OpenAI", env: ["OPENAI_API_KEY"], npm: "@ai-sdk/openai", models: { "gpt-4o": model("GPT-4o") } },
    "amazon-bedrock": {
      id: "amazon-bedrock",
      name: "Amazon Bedrock",
      env: ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_REGION", "AWS_BEARER_TOKEN_BEDROCK"],
      npm: "@ai-sdk/amazon-bedrock",
      models: { "us.anthropic.claude-opus-5-5": model("Claude Opus 5.5 (US)") },
    },
  }),
);
// A project's env variable, saved as the fake encryptor (--mock-ai) keeps it.
write(path.join(DATA, "env-vars.json"), JSON.stringify({ "p-demo": { DATABASE_URL: Buffer.from("secret").toString("base64") } }));
// Its worktrees are where Void makes them (they're its own, so they can be archived).
fs.writeFileSync(path.join(DATA, "worktrees.json"), JSON.stringify({ path: WORK }));
write(
  path.join(DATA, "projects.json"),
  JSON.stringify([
    { id: "p-demo", name: "demo", path: MAIN },
    { id: "p-notes", name: "Notes" },
  ]),
);
write(path.join(DATA, "sidebar.json"), JSON.stringify({ projects: ["p-demo", "p-notes"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches: { [API]: TASK, [UI]: TASK } }));
// The task used to check inline renaming belongs to the signed-in account.
write(path.join(DATA, "fake-account.json"), JSON.stringify({ user: { id: "u-ada", email: "ada@example.com" }, profile: {}, devices: [], github: "void-tester" }));
let n = 0;
/** A chat, Ada's unless a teammate made it: waiting on the user, closed, or its last reply finished. */
const thread = (projectId, worktreePath, title, { minutesAgo = 30, waiting, sideOf, finished, visibility, creator = { id: "u-ada", name: "Ada Lovelace" } } = {}) => {
  const id = `aaaaaaaa-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const at = Date.now() - minutesAgo * 60_000;
  const reply = waiting
    ? { parts: [{ type: "tool-ask_user_text", toolCallId: `w-${n}`, state: "output-available", input: { awaiting: waiting }, output: { shown: true } }], text: "" }
    : { text: "Sure.", ...(finished ? { finished: true } : {}) };
  const t = {
    id,
    projectId,
    worktreePath,
    worktreeLabel: worktreePath ? path.basename(worktreePath).replace("demo-", "") : "",
    title,
    createdAt: at,
    updatedAt: at + 1000,
    creator,
    visibility,
    model: "claude-sonnet-5-5",
    messages: [
      { id: `u-${id}`, role: "user", text: title, createdAt: at },
      { id: `a-${id}`, role: "assistant", createdAt: at + 1000, ...reply },
    ],
    ...(sideOf ? { role: "side", sideOf, archivedAt: at + 3000 } : {}),
  };
  write(path.join(DATA, "threads", `${id}.json`), JSON.stringify(t));
  return t;
};
const T = {
  plan: thread("p-demo", TASK, "Plan the work", { minutesAgo: 90 }),
  tests: thread("p-demo", TASK, "Write the tests", { minutesAgo: 80 }),
  // Nothing in its task waits on the user (which would put it under Needs you, not Working).
  api: thread("p-demo", API, "Build the API", { minutesAgo: 60 }),
  schema: thread("p-demo", API, "Check the schema", { minutesAgo: 55 }),
  // Its other branch's agent: a tab of the task's too, no row of its own.
  ui: thread("p-demo", UI, "Polish the UI", { minutesAgo: 50 }),
  feature: thread("p-demo", FEATURE, "Port from env", { minutesAgo: 40, waiting: "Review the plan", visibility: "shared" }),
  // Its reply not finished (as its agent didn't end it), its lines uncommitted: its row has their counts.
  dirty: thread("p-demo", DIRTY, "Big change", { minutesAgo: 35, visibility: "private" }),
  // Its reply finished, its work committed: its row's next step, Create PR.
  fresh: thread("p-demo", FRESH, "Fresh work", { minutesAgo: 34, finished: true }),
  folderless: thread("p-demo", null, "From before the folder", { minutesAgo: 33, visibility: "shared", creator: { id: "u-sam", name: "Sam" } }),
  notes: thread("p-notes", null, "Meeting notes", { minutesAgo: 32 }),
  ideas: thread("p-notes", null, "Ideas", { minutesAgo: 31 }),
  loose: thread(null, null, "A loose chat", { minutesAgo: 30, waiting: "Say which one" }),
};
// Archived sidebar items from two projects show the project and worktree together for the demo chat.
thread("p-demo", TASK, "An old idea", { minutesAgo: 70, sideOf: T.plan.id });
thread("p-notes", null, "Old notes", { sideOf: T.notes.id });
// Claude Code's sessions in the task's folder: in its Past chats, and suggested on its new chat page.
const claudeSession = (cwd, title, minutes) => {
  const id = randomUUID();
  // Long paths are cut at 200 characters, plus a hash, as Claude Code does.
  const name = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const file = path.join(HOME, ".claude", "projects", name.length > 200 ? `${name.slice(0, 200)}-1a2b3c` : name, `${id}.jsonl`);
  const stamp = new Date(Date.now() - minutes * 60_000).toISOString();
  const entries = [
    { type: "user", uuid: randomUUID(), timestamp: stamp, cwd, sessionId: id, message: { role: "user", content: title } },
    { type: "assistant", uuid: randomUUID(), timestamp: stamp, cwd, message: { role: "assistant", content: [{ type: "text", text: "Done." }] } },
    { type: "custom-title", customTitle: title, sessionId: id },
  ];
  write(file, entries.map((e) => JSON.stringify(e)).join("\n") + "\n");
  fs.utimesSync(file, (Date.now() - minutes * 60_000) / 1000, (Date.now() - minutes * 60_000) / 1000);
};
claudeSession(TASK, "Fix the login bug", 20);
claudeSession(TASK, "Refactor the API", 25);

// ---- in the page: boxes, and text's baseline (a marker on it) and lowercase letters' middle (the font's x-height)
function install() {
  const c2d = document.createElement("canvas").getContext("2d");
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.right, b: r.bottom };
  };
  function text(el) {
    if (!el) return null;
    const s = getComputedStyle(el);
    const marker = document.createElement("span");
    marker.style.cssText = "display:inline-block;width:0;height:0;margin:0;padding:0;border:0;vertical-align:baseline";
    el.appendChild(marker);
    const baseline = marker.getBoundingClientRect().bottom;
    marker.remove();
    c2d.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    const range = document.createRange();
    range.selectNodeContents(el);
    return {
      text: el.textContent.slice(0, 30),
      baseline,
      xMid: baseline - c2d.measureText("x").actualBoundingBoxAscent / 2,
      capMid: baseline - c2d.measureText("H").actualBoundingBoxAscent / 2,
      digitMid: baseline - c2d.measureText("0").actualBoundingBoxAscent / 2,
      left: range.getBoundingClientRect().left,
      box: box(el),
    };
  }
  /**
   * Words that are a text node of a flex box's own (a task's time, a group's name), where a marker after them would be a box
   * of its own: measured in a span of their own for the moment, then put back as they were.
   */
  const words = (el) => {
    const node = el && [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (!node) return null;
    const span = document.createElement("span");
    node.replaceWith(span);
    span.appendChild(node);
    const got = text(span);
    span.replaceWith(node);
    return got;
  };
  /** A row's or an item's leading icon: an svg, an agent's logo, a dot's slot. */
  const iconOf = (el) => {
    const first = el?.firstElementChild;
    return first && first.matches("svg, .agent-icon, .mark") ? first : null;
  };
  function settingsHeader(page) {
    const bar = page.querySelector(".page-main > .titlebar");
    const back = page.querySelector(".page-nav > .page-back");
    return {
      barButtons: bar.querySelectorAll("button").length,
      back: back && box(back), icon: back && box(back.querySelector("svg")), label: back && text(back.querySelector(".label")),
      region: back && getComputedStyle(back).webkitAppRegion,
      navBar: box(page.querySelector(".page-nav > .titlebar")),
      firstSection: box(page.querySelector(".page-nav > .settings-nav-item")),
    };
  }
  window.__align = { box, text, words, iconOf, settingsHeader };
}

function sidebarRows() {
  const { box, text, iconOf } = window.__align;
  // A project's tasks, opened out under it (as a task opened from its board opens it), aside: project-tasks.js has them.
  const rows = [...document.querySelectorAll(".sidebar .row:not(.project-tasks .row)")].map((row) => {
    const main = row.querySelector(":scope > .row-main");
    const icon = iconOf(main);
    return {
      name: main?.querySelector(".label")?.textContent.slice(0, 30),
      where: row.closest(".sidebar-top") ? "top" : row.closest(".sidebar-bottom") ? "bottom" : "tree",
      row: box(row),
      icon: icon ? box(icon) : null,
      // Anything after its name but its buttons (a project's row has none: its chats' state is on its board).
      extra: [...(main?.children ?? [])].filter((el) => !el.matches("svg, .agent-icon, .mark, .label, .row-keys")).map((el) => el.className),
      label: text(main?.querySelector(":scope > .label")),
      buttons: [...row.querySelectorAll(":scope > .row-buttons > button")].map((b) => ({ label: b.getAttribute("aria-label"), box: box(b), svg: box(b.querySelector("svg")) })),
    };
  });
  // The update card, the first at the sidebar's bottom: its box, its round button, and where its line starts.
  const bottom = document.querySelector(".sidebar-bottom");
  const updateRow = bottom.querySelector(":scope > .update-card");
  const update = updateRow?.querySelector(":scope > .update-button");
  const top = bottom.getBoundingClientRect().top + parseFloat(getComputedStyle(bottom).paddingTop);
  // The projects' heading, a row of its own, and New project's + at its end.
  const heading = document.querySelector(".sidebar-head");
  const plus = heading?.querySelector('button[aria-label="New project"]');
  return {
    rows,
    head: text(document.querySelector(".sidebar-head-label")),
    heading: heading && { row: box(heading), plus: box(plus) },
    update: update && { box: box(update), svg: box(update.querySelector("svg")), row: box(updateRow), first: bottom.firstElementChild === updateRow, top },
  };
}

/**
 * A row's last button (+) as far in from the row's end as from its background's top and bottom (docs/
 * design.md, Hover buttons): its background 1 in from the row's top and bottom, the sidebar's and the board's.
 */
function endInsets(what, row, button) {
  const top = button.y - (row.y + 1);
  const bottom = row.b - 1 - button.b;
  const right = row.r - button.r;
  return offBy(
    [
      [`${what}: in from the end − from the top`, right, top],
      [`${what}: in from the end − from the bottom`, right, bottom],
    ],
    0.01,
  );
}

/** Each card on the board: its box, its face, and its sessions' titles, pull requests, and dots or times. */
function cards() {
  const { box, text, words } = window.__align;
  return [...document.querySelectorAll(".kanban .card")].map((card) => ({
    name: card.querySelector(".card-who > .label").textContent,
    card: box(card),
    face: box(card.querySelector(".card-head > .avatar")),
    sessions: [...card.querySelectorAll(".card-session")].map((session) => ({
      name: session.dataset.title,
      line: box(session),
      label: text(session.querySelector(":scope > .label")),
      pr: box(session.querySelector(":scope > .card-pr > .pr-icon")),
      dot: box(session.querySelector(":scope > .card-state > .activity-dot")),
      time: words(session.querySelector(":scope > .card-state > .task-time")),
    })),
  }));
}

/**
 * The board's pinned rows, a table's: its state's dot, its name, its line counts, its pull requests, its group, who made it,
 * when, and its buttons. And their heading, its caret and its name.
 */
function kanbanRows() {
  const { box, text, words } = window.__align;
  const rows = [...document.querySelectorAll('.kanban-group[data-group="pinned"] .task-row')].map((row) => {
    const title = row.querySelector(":scope > .task-title");
    const fill = getComputedStyle(row, "::before");
    return {
      name: row.dataset.title.slice(0, 30),
      group: row.closest(".kanban-group")?.dataset.group,
      row: box(row),
      // Each column's left edge.
      columns: [...row.children].map((el) => box(el).x),
      // Just me, in its who column (the user's call, Dec 19: "the justme move to the who or justme").
      ghost: box(row.querySelector(":scope > .task-person > .task-share-icon svg")),
      background: [getComputedStyle(row).background, fill.background, fill.boxShadow].join(" "),
      label: text(title?.querySelector(":scope > .label")),
      // Its group's tag (yours with none, the blank one, there while hidden), in its first column (RowGroup's).
      lead: box(row.querySelector(":scope > .task-lead .group-icon")),
      // Its state's dot, in its last column, at its right end (RowState's: the user's call, Dec 23).
      dot: box(row.querySelector(":scope > .task-state .activity-dot")),
      title: box(title),
      lines: box(title?.querySelector(":scope > .line-counts")),
      history: box(row.querySelector(":scope > .task-history")),
      creator: box(row.querySelector(":scope > .task-person")),
      added: text(title?.querySelector(":scope > .line-counts .added")),
      prs: box(row.querySelector(":scope > .task-history .row-pr svg")),
      person: box(row.querySelector(":scope > .task-person .avatar")),
      personName: text(row.querySelector(":scope > .task-person .label")),
      time: words(row.querySelector(":scope > .task-time")),
      // Its time's cell (its ⋯ not over it: over its status, at the far right).
      timeCell: box(row.querySelector(":scope > .task-time")),
      buttons: [...row.querySelectorAll(":scope > .task-more button")].map((b) => ({ label: b.getAttribute("aria-label"), box: box(b), svg: box(b.querySelector("svg")) })),
      state: box(row.querySelector(":scope > .task-state")),
    };
  });
  const headings = [...document.querySelectorAll(".kanban .kanban-heading")].map((heading) => {
    const caret = heading.querySelector(":scope > .caret");
    const b = box(heading);
    return {
      group: heading.closest(".kanban-group")?.dataset.group,
      // Its box: what's in it is in its middle.
      background: { y: b.y, b: b.b },
      // Its edges and height, its rows' too.
      edges: { x: b.x, r: b.r, h: b.h },
      caret: box(caret),
      // No icon of its own: its arrow in the icon's place.
      icons: heading.querySelectorAll(":scope > .state-icon").length,
      label: words(heading.querySelector(":scope > .label")),
      count: words(heading.querySelector(":scope > .kanban-count")),
    };
  });
  return { rows, headings };
}

function bars() {
  const { box, text } = window.__align;
  const bar = (el) =>
    el && {
      box: box(el),
      border: parseFloat(getComputedStyle(el).borderBottomWidth),
      buttons: [...el.querySelectorAll(":scope > .icon-button, :scope > .panel-toggles > .icon-button")].map((b) => ({
        label: b.getAttribute("aria-label"),
        box: box(b),
        // A small one (the column's +, the task tabs' own): --control-sm.
        small: b.classList.contains("small"),
        svg: box(b.querySelector("svg")),
      })),
    };
  return {
    title: bar(document.querySelector(".page-title")),
    header: bar(document.querySelector(".main-header")),
    side: bar(document.querySelector(".side-tabs")),
  };
}

function menus() {
  const { box, text, iconOf } = window.__align;
  return [...document.querySelectorAll(".menu")].map((menu) => ({
    box: box(menu),
    items: [...menu.querySelectorAll(".menu-item")].map((item) => ({
      name: item.querySelector(".label")?.textContent.slice(0, 30),
      box: box(item),
      icon: box(iconOf(item)),
      label: text(item.querySelector(".label")),
      key: text(item.querySelector(".menu-key")),
      drawn: [...item.querySelectorAll(".menu-key .key-drawn svg")].map(box),
      glyphs: item.querySelector(".menu-key")?.textContent.match(/[⌘⇧⌥↩]/g)?.length ?? 0,
    })),
  }));
}

function tooltips() {
  const { box, text } = window.__align;
  return [...document.querySelectorAll(".tooltip")].map((tip) => {
    const lines = tip.querySelector(".tip-list") ? [...tip.querySelector(".tip-list").children].map(text) : [text(tip)];
    return { content: tip.textContent.slice(0, 40), box: box(tip), lines, keys: text(tip.querySelector(".tip-keys")), drawn: [...tip.querySelectorAll(".tip-keys .key-drawn svg")].map(box), glyphs: tip.querySelector(".tip-keys")?.textContent.match(/[⌘⇧⌥↩]/g)?.length ?? 0 };
  });
}

function newChat() {
  const { box, text } = window.__align;
  const list = document.querySelector(".new-chat-agents");
  const textarea = document.querySelector(".new-chat .composer textarea");
  return (
    list && {
      head: text(list.querySelector(".new-chat-agents-head")),
      items: [...list.querySelectorAll(".new-chat-agent")].map((b) => ({ box: box(b), icon: box(b.querySelector(".agent-icon")), label: text(b.querySelector(".label")) })),
      textLeft: textarea.getBoundingClientRect().left + parseFloat(getComputedStyle(textarea).paddingLeft),
      // The box's + (AddFiles), first on its words' line, and its icon: the top of a column of icons down the box's left.
      plus: box(document.querySelector(".new-chat .composer-add")),
      plusIcon: box(document.querySelector(".new-chat .composer-add svg")),
      // No group's tag under it (the user's call, Dec 22: "remove the group picker thing under the chatbar").
      group: document.querySelector(".new-chat :is(.group-icon, .group-button)") !== null,
    }
  );
}

/** Measure the folder and environment variable rows in Project settings. */
function projectSettings() {
  const { box, text, settingsHeader } = window.__align;
  const page = document.querySelector(".page.project-settings");
  const m = page.querySelector(".settings-page");
  const folder = m.querySelector(".project-folder-setting");
  return {
    header: settingsHeader(page),
    // Its picker at the row's right (its folder's icon and name), its path under the row's name.
    folder: folder && {
      box: box(folder),
      icons: [...folder.querySelectorAll("svg")].map(box),
      name: box(folder.querySelector(".folder-name")),
      path: box(folder.closest(".setting").querySelector(".folder-path")),
      label: box(folder.closest(".setting").querySelector(".setting-name")),
      row: box(folder.closest(".setting")),
    },
    envVars: [...m.querySelectorAll('[data-setting="Environment variables"] .setting-list li')].map((li) => ({ box: box(li), icons: [...li.querySelectorAll("svg")].map(box), name: text(li.querySelector(".setting-list-name")) })),
  };
}

function dialogs() {
  const { box, text, iconOf, settingsHeader } = window.__align;
  const alert = document.querySelector(".alert");
  const m = document.querySelector(".page.settings");
  // The section scrolled to: the one at the top of the page of them, just under its top fade (its scroll padding).
  const view = m?.querySelector(".settings-page");
  const padding = view ? parseFloat(getComputedStyle(view).scrollPaddingTop) || 0 : 0;
  const page = view && [...view.querySelectorAll(".settings-section")].find((s) => {
    const top = s.getBoundingClientRect().top - view.getBoundingClientRect().top;
    return top > -1 && top < padding + 1;
  });
  const head = m?.querySelector(".connect-head");
  return {
    alert: alert && { box: box(alert), buttons: [...alert.querySelectorAll(".alert-buttons .button")].map(box) },
    settings: m && {
      box: box(m),
      header: settingsHeader(m),
      column: box(m.querySelector(".page-nav")),
      sidebar: box(document.querySelector(".sidebar")),
      nav: [...m.querySelectorAll(".settings-nav-item")].map((i) => ({ box: box(i), icon: box(iconOf(i)), label: text(i.querySelector(".label")) })),
      closed: [...(page?.querySelectorAll(".archived li") ?? [])].map((li) => ({ label: text(li.querySelector(".label")), svgs: [...li.querySelectorAll(".icon-button svg")].map(box) })),
      back: head && { svg: box(head.querySelector(".icon-button svg")), title: text(head.querySelector(".connect-title")), column: text(page.querySelector(".setting-name"))?.left },
      methods: [...m.querySelectorAll(".connect-method")].map((l) => ({ radio: box(l.querySelector(".radio")), label: text(l.querySelector(":scope > span")) })),
    },
  };
}

// ---- what's off, by the rules: each a list of what's off and by how much, empty when all's well
const r2 = (v) => +v.toFixed(2);
const frac = (v) => Math.abs(v - Math.round(v)) > 0.01;
/** Icons beside words, [what, icon's box, words' metrics]: those whose middle is off the lowercase letters' by more than NEAR. */
const offCenter = (pairs) => pairs.filter(([, icon, t]) => icon && t && Math.abs(icon.cy - t.xMid) > NEAR).map(([what, icon, t]) => `${what}: ${r2(icon.cy - t.xMid)}`);
/** Boxes, [what, box, axes]: those not on whole pixels; across too, unless they follow words, whose widths are any. */
const offPixels = (boxes) =>
  boxes.filter(([, b, axes = "xywh"]) => b && [...axes].some((k) => frac(b[k]))).map(([what, b, axes = "xywh"]) => `${what}: ${[...axes].filter((k) => frac(b[k])).map((k) => `${k} ${r2(b[k])}`).join(" ")}`);
/** Things that should be the same, [what, a, b, how near]: those further apart than that (NEAR, unless given). */
const offBy = (pairs, near = NEAR) =>
  pairs.filter(([, a, b, close = near]) => a !== undefined && b !== undefined && Math.abs(a - b) > close).map(([what, a, b]) => `${what}: ${r2(a - b)}`);

let app;
let page;
/** The window's pixels in a rect, as the screen has them. */
const capture = (r) => app.evaluate(async ({ BrowserWindow }, r) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(r)).toPNG().toString("base64"), r);
/** Each row of a picture: its pixel most unlike the first, as a share of the most unlike of all (1: the ink's color). */
const rowsOf = (png) =>
  page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const diff = (i) => Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]);
    const rows = Array.from({ length: c.height }, (_, y) => Math.max(...Array.from({ length: c.width }, (_, x) => diff((y * c.width + x) * 4))));
    const most = Math.max(...rows) || 1;
    return rows.map((v) => v / most);
  }, png);
/** Where text's ink starts and ends in a strip, in screen pixels: rows more than half its color. */
async function inkOf(r) {
  const rows = await rowsOf(await capture(r));
  return { top: rows.findIndex((v) => v > 0.5), bottom: rows.findLastIndex((v) => v > 0.5) };
}
/** A 1px border through a box's top edge: crisp when it's whole screen pixels of one color, as many as the screen has to a pixel. */
async function crispTop(b, scale) {
  const rows = await rowsOf(await capture({ x: Math.round(b.cx), y: Math.floor(b.y) - 2, width: 1, height: 6 }));
  const inked = rows.filter((v) => v > 0.05);
  return { crisp: inked.length === scale && inked.every((v) => Math.abs(v - inked[0]) < 0.05), rows: rows.map(r2) };
}

function checkSidebar(theme, { rows, head, heading, update }) {
  const at = (what) => `${theme}: ${what}`;
  const named = (r) => `"${r.name}"`;
  // Its chats' state is on their tasks, on its board: a project's row is its letter and name alone.
  const marked = rows.filter((r) => r.extra.length > 0).map(named);
  check(marked.length === 0, at("no row has a state mark: its icon or letter, and its name"), marked);
  const centered = offCenter(
    rows.flatMap((r) => [
      [`${named(r)} icon`, r.icon, r.label],
      ...r.buttons.map((b) => [`${named(r)} ${b.label}`, b.svg, r.label]),
    ]),
  );
  check(centered.length === 0, at("in every row, icons and buttons sit on the middle of its name's lowercase letters"), centered);
  const middles = offBy(rows.flatMap((r) => [[`${named(r)} icon`, r.icon?.cy, r.row.cy], ...r.buttons.map((b) => [`${named(r)} ${b.label}`, b.box.cy, r.row.cy])]), 0.01);
  check(middles.length === 0, at("icons and buttons are in the middle of their row, its background as far over them as under"), middles);
  const pixels = offPixels(
    rows.flatMap((r) => [
      [`${named(r)} row`, r.row],
      [`${named(r)} icon`, r.icon],
      ...r.buttons.flatMap((b) => [
        [`${named(r)} ${b.label}`, b.box],
        [`${named(r)} ${b.label}'s icon`, b.svg],
      ]),
    ]),
  );
  check(pixels.length === 0, at("the rows' icons and buttons are on whole pixels"), pixels);
  const ends = [
    ...rows.flatMap((r) => r.buttons.slice(-1).flatMap((b) => endInsets(`${named(r)} ${b.label}`, r.row, b.box))),
    ...(heading ? endInsets("Projects' +", heading.row, heading.plus) : ["no Projects heading"]),
  ];
  check(
    rows.some((r) => r.buttons.length > 0) && ends.length === 0,
    at("the + on each project and on Projects is as far in from its end as from its background's top and bottom"),
    ends,
  );
  // Columns: New's and Settings' names at one edge, their icons' middles at another; the projects' names (no letter
  // before them) where their Projects heading's words start.
  const lefts = (among, pick) => [...new Set(among.map(pick).filter((v) => v !== undefined).map(r2))];
  const iconed = rows.filter((r) => r.where !== "tree");
  const projects = rows.filter((r) => r.where === "tree");
  const columns = [lefts(iconed, (r) => r.label?.left), lefts(iconed, (r) => r.icon?.cx), lefts([...projects.map((r) => r.label), head], (l) => l?.left)]
    .filter((l) => l.length > 1)
    .map((l) => `not one edge: ${l}`);
  check(
    ["top", "tree", "bottom"].every((where) => rows.some((r) => r.where === where)) && projects.every((r) => !r.icon) && columns.length === 0,
    at("New's and Settings' names start at one edge, their icons' middles at another; the projects' names, alone, where their heading's words do"),
    columns,
  );
  // The update card, first at the sidebar's bottom (a notification over its rows: the user's call, Dec 23), 8 over the row under
  // it; its round button in the same column as the projects' +.
  const first = rows.find((r) => r.where === "bottom");
  const plus = projects.flatMap((r) => r.buttons.filter((b) => b.label === "New session"));
  const off = update && plus.length > 0
    ? [
        ...(update.first ? [] : ["the update card isn't the first at the sidebar's bottom"]),
        ...offPixels([["the update button", update.box], ["its icon", update.svg]]),
        ...offBy(
          [
            ...plus.map((b) => ["its button's middle − a row's +, across", update.box.cx, b.box.cx]),
            ["its icon's middle − its button's, across", update.svg.cx, update.box.cx],
            ["its icon's middle − its button's", update.svg.cy, update.box.cy],
            ["its button's middle − its row's", update.box.cy, update.row.cy],
            ["the row under it's top − its card's bottom (8)", first.row.y - update.row.b, 8],
          ],
          0.51,
        ),
      ]
    : [update ? "no project's +" : "no update card"];
  check(off.length === 0, at("the update card, first at the sidebar's bottom, 8 over the rows; its round button lines up with the projects' +"), off);
}

/**
 * The people's cards, side by side: 8 apart, as wide, each 142 tall. On each, a session's title starts where the face does; its
 * dot or, with none, when it was written to ends 14 in from the card's right; its pull request's icon is in a column with the
 * others'. Dots and icons sit on the title's lowercase letters, when on its baseline, all on whole pixels.
 */
function checkCards(theme, all) {
  const at = (what) => `${theme}: ${what}`;
  const sessions = all.flatMap((c) => c.sessions);
  check(
    all.length === 2 && sessions.every((s) => !s.dot !== !s.time) && ["dot", "time", "pr"].every((kind) => sessions.some((s) => s[kind])),
    at("the people's cards have a session with a dot, one with when it was written to, never both, and one with a pull request"),
    all.map((c) => [c.name, ...c.sessions.map((s) => [s.name, !!s.dot, s.time?.text, !!s.pr])]),
  );
  const off = all.flatMap(({ name, card, face, sessions }, i) => [
    ...offBy(
      [
        [`${name}'s card's height − 142`, card.h, 142],
        ...(i ? [[`${name}'s card's gap − 8`, card.x - all[i - 1].card.r, 8], [`${name}'s card's top off the first's`, card.y, all[0].card.y], [`${name}'s card's width off the first's`, card.w, all[0].card.w]] : []),
      ],
      0.01,
    ),
    ...offBy(
      sessions.flatMap((s) => [
        [`"${s.name}"'s title off the face's left`, s.label.left, face.x],
        [`"${s.name}"'s end off 14 in from the card's right`, (s.dot ?? s.time?.box)?.r, card.r - 14],
        [`"${s.name}"'s pull request off the others'`, s.pr?.cx, sessions.find((other) => other.pr)?.pr.cx, 0.01],
        [`"${s.name}"'s time's baseline`, s.time?.baseline, s.label.baseline],
      ]),
    ),
    ...offCenter(sessions.flatMap((s) => [[`"${s.name}"'s dot`, s.dot, s.label], [`"${s.name}"'s pull request`, s.pr, s.label]])),
    ...offPixels([[`${name}'s card`, card], [`${name}'s face`, face], ...sessions.flatMap((s) => [[`"${s.name}"`, s.line], [`"${s.name}"'s dot`, s.dot], [`"${s.name}"'s pull request`, s.pr]])]),
  ]);
  check(off.length === 0, at("the people's cards, 142 tall, as wide, 8 apart: each session's title starts where the face does, its dot or time ends 14 in from the card's right, its pull request in a column"), off);
}

/**
 * The Kanban's task rows: their dots, pull requests' buttons, avatars and buttons on their names' lowercase letters'
 * middle, in their rows' middle; their smaller words (who made it, when) on their names' baseline; all on whole pixels;
 * names, places and every column each at one edge. Each group's heading: its caret and icon on its name's lowercase
 * letters' middle, in its background's middle; as tall and wide as its rows; their titles under its name, their dots under
 * its icon.
 */
function checkKanban(theme, { rows, headings }) {
  const at = (what) => `${theme}: ${what}`;
  const named = (r) => `"${r.name}"`;
  const kinds = new Set(rows.flatMap((r) => [r.ghost && "who sees it", r.dot && "dot", r.prs && "pull requests", r.person && "person", r.time && "time", r.buttons.length > 0 && "buttons"]));
  const want = ["who sees it", "dot", "pull requests", "person", "time", "buttons"];
  check(want.every((k) => kinds.has(k)), at("the board's task rows have every kind of indicator"), [...kinds]);
  const privateRow = rows.find((r) => r.name === T.dirty.title);
  const teamRow = rows.find((r) => r.name === T.feature.title);
  check(
    privateRow?.ghost && Math.abs(privateRow.ghost.cx - privateRow.creator.cx) <= 0.5 &&
      teamRow && !teamRow.ghost && privateRow.timeCell.x === teamRow.timeCell.x && privateRow.background === teamRow.background,
    at("only private tasks show Just me, in the who column where a face would be. Both rows keep matching backgrounds and aligned timestamps"),
    [privateRow, teamRow].map((r) => [r?.name, r?.background, r?.ghost, r?.creator]),
  );
  const counts = rows.filter((r) => r.lines);
  check(
    counts.some((r) => !r.prs) && counts.every((r) => r.lines.x >= r.label.box.r + 8 && r.lines.r === r.title.r && r.title.r + 8 === r.history.x),
    at("line counts end 8px before the history column, including when it is empty"),
    counts.map((r) => [r.name, r.label.box.r, r.lines.x, r.lines.r, r.ghost, r.history, r.title.r]),
  );
  check(
    // Its status after its time, at its right end, 12 in from it (the user's call, Dec 23).
    rows.every((r) => [r.history, r.creator, r.timeCell].every((cell, i) => cell?.w === 24 && cell.x === r.history.x + 32 * i)
      && r.state?.w === 14 && Math.abs(r.state.x - (r.timeCell.r + 8)) < 0.01 && Math.abs(r.row.r - r.state.r - 12) < 0.01
      && (!r.prs || r.prs.cx === r.history.cx) && (!r.person || r.person.cx === r.creator.cx)),
    at("history, who and time columns are centered 32px apart with empty columns reserved; the status 8 past the time, 12 from the row's end"),
    rows.map((r) => [r.name, r.history.cx, r.creator.cx, r.timeCell.cx, r.state?.x, r.state?.r, r.row.r]),
  );
  const centered = offCenter(
    rows.flatMap((r) => [
      [`${named(r)} who sees it`, r.ghost, r.label],
      [`${named(r)} avatar`, r.person, r.label],
      [`${named(r)} pull requests`, r.prs, r.label],
      ...r.buttons.map((b) => [`${named(r)} ${b.label}`, b.svg, r.label]),
    ]),
  );
  check(centered.length === 0, at("on every task's row, who sees it, its avatar, pull requests and buttons sit on the middle of its name's lowercase letters"), centered);
  const words = offBy(
    rows.flatMap((r) => [
      [`${named(r)} person's baseline`, r.personName?.baseline, r.label?.baseline],
      [`${named(r)} line counts' baseline`, r.added?.baseline, r.label?.baseline],
      [`${named(r)} time's baseline`, r.time?.baseline, r.label?.baseline],
    ]),
  );
  check(words.length === 0, at("line counts, creator and time share the task name's baseline"), words);
  const middles = offBy(
    rows.flatMap((r) => [
      [`${named(r)} who sees it`, r.ghost?.cy, r.row.cy],
      [`${named(r)} avatar`, r.person?.cy, r.row.cy],
      [`${named(r)} dot`, r.dot?.cy, r.row.cy],
      ...r.buttons.map((b) => [`${named(r)} ${b.label}`, b.box.cy, r.row.cy]),
    ]),
    0.01,
  );
  check(middles.length === 0, at("who sees each, dots, avatars and buttons are in the middle of their row"), middles);
  const pixels = offPixels(
    rows.flatMap((r) => [
      [`${named(r)} row`, r.row],
      [`${named(r)} who sees it`, r.ghost],
      [`${named(r)} avatar`, r.person],
      ...r.buttons.flatMap((b) => [
        [`${named(r)} ${b.label}`, b.box],
        [`${named(r)} ${b.label}'s icon`, b.svg],
      ]),
    ]),
  );
  check(pixels.length === 0, at("the task rows' who-sees-it icons, avatars and buttons are on whole pixels"), pixels);
  // Its icon in its status's middle, at the row's right end (the user's call, Dec 23: "the ... should go in rightmost column").
  const atEnd = rows.flatMap((r) => r.buttons.flatMap((b) => (r.state && Math.abs(b.svg.cx - r.state.cx) > 0.5 ? [[`${named(r)} ${b.label}`, b.svg.cx, r.state.cx]] : [])));
  check(rows.some((r) => r.buttons.length > 0) && atEnd.length === 0, at("each task's ⋯ icon in its status's middle, at its row's right end"), atEnd);
  const lefts = (pick) => [...new Set(rows.map(pick).filter((v) => v !== undefined && v !== null).map(r2))];
  const columns = [lefts((r) => r.label?.left), ...rows[0].columns.map((_, i) => lefts((r) => r.columns[i]))].filter((l) => l.length > 1).map((l) => `not one edge: ${l}`);
  check(rows.length > 1 && columns.length === 0, at("the task rows' names, and each of their columns, start at one edge"), { columns, rows: rows.map((r) => [r.name, r2(r.label?.left ?? 0), ...r.columns.map(r2)]) });
  // Each group's heading over its rows: its caret and icon on its name, in its middle; as tall and wide as they are; its
  // name over their names.
  const shown = headings.filter((h) => rows.some((r) => r.group === h.group));
  const heads = shown.flatMap((h) => {
    const under = rows.filter((r) => r.group === h.group);
    const middle = (h.background.y + h.background.b) / 2;
    return [
      // On its name's capitals' middle (Needs you, Ready: what the eye goes by), not its lowercase letters' as a row's.
      ...(h.icons ? [`${h.group}'s heading has an icon`] : []),
      ...offBy([[`${h.group}'s caret off its name's capitals' middle`, h.caret.cy, h.label.capMid]]),
      ...offBy([[`${h.group}'s caret off its middle`, h.caret.cy, middle]], 0.01),
      ...offBy(
        under.flatMap((r) => [
          [`${h.group}'s left off ${named(r)}'s`, h.edges.x, r.row.x],
          [`${h.group}'s right off ${named(r)}'s`, h.edges.r, r.row.r],
          [`${h.group}'s height off ${named(r)}'s`, h.edges.h, r.row.h],
        ]),
      ),
      // Its rows not a level in (the user's call, Dec 23: "do not tab it out in the projectboard ; text should naturally align
      // from dropdown container to subitems"; a level in from Dec 17): their titles where its name starts, their group's tag
      // under its arrow, its 14 the usual 8 before their titles (the user's call, Dec 22: "too much space between leftmost icon
      // and name of session can u reduce?"); their status at their right end, a Repeats icon filling its 14, a dot (8 across) by
      // its middle 7 in.
      ...offBy(under.filter((r) => r.lead).map((r) => [`${h.group}'s arrow over ${named(r)}'s group's tag`, h.caret.cx, r.lead.cx])),
      ...offBy(under.filter((r) => r.icon).map((r) => [`${named(r)}'s icon in its status's place`, r.state.x, r.icon.x])),
      ...offBy(under.filter((r) => r.dot).map((r) => [`${named(r)}'s dot in its status's middle`, r.state.cx, r.dot.cx])),
      ...offBy(under.map((r) => [`${named(r)}'s title under ${h.group}'s name`, h.label.left, r.label?.left ?? 0])),
      ...offPixels([[`${h.group}'s caret`, h.caret]]),
      ...(h.count ? offBy([[`${h.group}'s count off its name's baseline`, h.count.baseline, h.label.baseline]]) : [`${h.group}'s count missing`]),
    ];
  });
  check(shown.length > 0 && heads.length === 0, at("each group's heading: no icon, its caret (in the icon's place) on its name's capitals' middle, its count on its name's baseline, in its middle; as tall and wide as its rows; its rows a level in: their titles past its name, their groups' tags where it starts, their icons and dots at their end"), heads);
}

/**
 * The chat's header, and the column's tab bar beside it: buttons of one size (but the +, as tall as the row) on whole pixels,
 * as far from its top as from its border. Over them, the title bar: as tall, on whole pixels, the header right under it.
 */
function checkBars(theme, { title, header, side }, open) {
  const at = (what) => `${theme}: ${what}${open ? ", the column beside the chat open" : ""}`;
  const off = [];
  for (const bar of [header, side].filter(Boolean)) {
    const top = bar.box.y;
    const bottom = bar.box.b - bar.border;
    for (const b of bar.buttons) {
      // The column's + follows its tabs, so only its height and its edges' heights are whole pixels.
      off.push(...offPixels([[`${b.label}`, b.box, b.small ? "ywh" : "xywh"], [`${b.label}'s icon`, b.svg, b.small ? "ywh" : "xywh"]]));
      off.push(...offBy([[`${b.label}: room over − under`, b.box.y - top, bottom - b.box.b, 0.01], [`${b.label}'s icon off its middle`, b.svg.cy, b.box.cy, 0.01], [`${b.label}'s icon off its middle across`, b.svg.cx, b.box.cx, 0.01]]));
      // The + after the column's tabs, a small one (the task tabs' own): 24 square; the others 28.
      const size = b.small ? 24 : 28;
      if (b.box.w !== size || b.box.h !== size) off.push(`${b.label}: ${b.box.w}×${b.box.h}, not ${size}×${size}`);
    }
  }
  if (side) off.push(...offBy([["column's tab bar's height − header's", side.box.h, header.box.h, 0.01]]));
  check(off.length === 0, at("the header's buttons are one size, on whole pixels, in the middle of its height over its border"), off);
  const over = title
    ? [
        ...offPixels([["title bar", title.box, "yh"]]),
        // The title bar is a page's, 9 taller than the header (--title-bar 40 over --bar 32, and a pixel at its top under the window's edge).
        ...offBy([["title bar's height − header's − 9", title.box.h - 9, header.box.h, 0.01], ["header's top − the title bar's bottom", header.box.y, title.box.b, 0.01]]),
        // No buttons in it: its project's name (before its title) is what goes back to its board.
        ...(title.buttons.length > 0 ? [`title bar's buttons: ${title.buttons.map((b) => b.label)}`] : []),
      ]
    : ["no title bar"];
  check(over.length === 0, at("over them, the title bar: 9 taller (a pixel under the window's edge), on whole pixels, no buttons in it, the header right under it"), over);
}

/**
 * A menu's entries: on whole pixels down, icons on their words' lowercase letters, keys and numbers on their baseline, a
 * drawn key (⌘ ⇧ ⌥ ↩: Keys) on the words' lowercase letters as an icon is (a font's ↩ sat high on its baseline).
 */
function checkMenu(theme, name, list) {
  const off = [];
  for (const m of list) {
    off.push(...offPixels([["menu", m.box, "xyh"], ...m.items.map((i) => [`"${i.name}"`, i.box, "xyh"]), ...m.items.map((i) => [`"${i.name}" icon`, i.icon])]));
    off.push(...offCenter(m.items.map((i) => [`"${i.name}" icon`, i.icon, i.label])));
    off.push(...offCenter(m.items.flatMap((i) => i.drawn.map((d, n) => [`"${i.name}" drawn key ${n + 1}`, d, i.label]))));
    off.push(...m.items.filter((i) => i.glyphs !== i.drawn.length).map((i) => `"${i.name}": ${i.glyphs - i.drawn.length} of ⌘ ⇧ ⌥ ↩ typed, not drawn`));
    off.push(...offBy(m.items.flatMap((i) => [[`"${i.name}" key`, i.key?.baseline, i.label?.baseline], [`"${i.name}" icon off its middle`, i.icon?.cy, i.box.cy, 0.01]])));
  }
  check(list.length > 0 && off.length === 0, `${theme}: ${name}: entries on whole pixels, icons on their words' lowercase letters, keys on their baseline`, off);
}

/** Tooltips: whole pixels tall and down, their words in their middle; keys on the words' baseline. */
function checkTips(theme, name, list) {
  const off = [];
  for (const t of list) {
    off.push(...offPixels([[`"${t.content}"`, t.box, "yh"]]));
    if (t.lines.length === 1) off.push(...offBy([[`"${t.content}" capitals' middle − its middle`, t.lines[0].capMid, t.box.cy]]));
    off.push(...offBy([[`"${t.content}" keys' baseline`, t.keys?.baseline, t.lines[0]?.baseline]]));
    off.push(...offCenter(t.drawn.map((d, n) => [`"${t.content}" drawn key ${n + 1}`, d, t.lines[0]])));
    if (t.glyphs !== t.drawn.length) off.push(`"${t.content}": ${t.glyphs - t.drawn.length} of ⌘ ⇧ ⌥ ↩ typed, not drawn`);
  }
  check(list.length > 0 && off.length === 0, `${theme}: ${name}'s tooltip: whole pixels, its words in its middle`, off);
}

/** The composer starts with +, its icon's middle the logos' (no group picker in the box: the user's call, Dec 22). */
function checkNewChat(theme, nc) {
  const off = !nc
    ? ["no chats to go on with"]
    : !nc.plus || !nc.plusIcon || nc.group
      ? [nc.group ? "a group's tag under the box" : "no + in the box"]
      : [
          ...offCenter(nc.items.map((i) => [`"${i.label.text}" logo`, i.icon, i.label])),
          ...offPixels(nc.items.flatMap((i) => [[`"${i.label.text}"`, i.box, "xyh"], [`"${i.label.text}" logo`, i.icon, "yh"]])),
          ...offBy([
            ["heading's left − logos'", nc.head.left, nc.items[0].icon.x],
            ["gap after the attachment button − 6px", nc.textLeft - nc.plus.r, 6],
          ]),
          ...offBy(nc.items.map((i) => [`"${i.label.text}" logo's middle − the +'s icon's`, i.icon.cx, nc.plusIcon.cx]), 1),
        ];
  check(off.length === 0, `${theme}: Continue in Void and the new session box align`, off);
}

/**
 * Both settings pages: Back the column's first row, under its title bar, a section's row's size and where they start, 8
 * more under it before them (the user's call, Dec 19: "shouldnt Back be in the sidebar not the top bar?"); no × at all, the
 * header over the content empty ("there shouldnt be an x button in settings").
 */
function checkSettingsHeader(name, h) {
  const off = !h.back ? ["no Back in the column"] : [
    ...offPixels([["Back", h.back, "xyh"], ["Back's arrow", h.icon]]),
    ...offCenter([["Back's arrow", h.icon, h.label]]),
    ...offBy([
      ["Back under the column's title bar", h.back.y, h.navBar.b],
      ["Back's left, the sections'", h.back.x, h.firstSection.x],
      ["Back's width, a section's", h.back.w, h.firstSection.w],
      ["Back's height, a section's", h.back.h, h.firstSection.h],
      ["the sections 10 under Back (8, and the column's 2)", h.firstSection.y - h.back.b, 10],
    ], 0.01),
  ];
  check(!off.length && h.label?.text === "Back" && h.region === "no-drag" && h.barButtons === 0,
    `${name}: Back atop its column of sections, a section's row's size, outside the drag area; nothing in the header (no ×)`, { off, region: h.region, barButtons: h.barButtons });
}

function checkProjectSettings(theme, s) {
  checkSettingsHeader(`${theme}: Project settings`, s.header);
  const off = [];
  if (s.folder) {
    const { box, icons, name, path, label, row } = s.folder;
    off.push(...offBy([
      ...icons.map((icon, i) => ["folder icon " + i, icon.cy, box.cy]),
      ["folder name", name.cy, box.cy],
      ["folder picker", box.cy, row.cy],
      ["folder label and path left edges", label.x, path.x],
    ]));
    if (path.y < label.b) off.push("folder path must be below its label");
  }
  for (const v of s.envVars) off.push(...offCenter(v.icons.map((icon, i) => [`"${v.name.text}" icon ${i}`, icon, v.name])), ...offPixels([[`"${v.name.text}"`, v.box, "xyh"]]));
  check(s.folder?.icons.length === 1 && s.envVars.length > 0 && off.length === 0, `${theme}: Project settings: its folder's name in its picker at the row's right (its icon centered), its path under the row's name; aligned variable rows`, off);
}

function checkSettings(theme, page, s) {
  checkSettingsHeader(`${theme}: Settings (${page})`, s.header);
  const off = [
    ...offPixels([["page", s.box], ...s.nav.map((i) => [`"${i.label.text}"`, i.box, "xyh"]), ...s.nav.map((i) => [`"${i.label.text}" icon`, i.icon])]),
    ...offCenter(s.nav.map((i) => [`"${i.label.text}" icon`, i.icon, i.label])),
    ...offBy([["the column's width − the sidebar's and its edge", s.column.w, s.sidebar.w + 1]]),
    ...offCenter(s.closed.flatMap((c) => c.svgs.map((svg, i) => [`"${c.label.text}" button ${i}`, svg, c.label]))),
  ];
  if (s.back) off.push(...offCenter([["back", s.back.svg, s.back.title]]), ...offBy([["back icon's left − the page's names'", s.back.svg.x, s.back.column]]));
  for (const m of s.methods) off.push(...offCenter([[`"${m.label.text}" radio`, m.radio, m.label]]), ...offPixels([[`"${m.label.text}" radio`, m.radio, "yh"]]));
  check(off.length === 0, `${theme}: Settings (${page}) on whole pixels, its icons, radios and arrows on their words' lowercase letters`, off);
}

(async () => {
  app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai", RETINA],
    env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: path.join(WORK, "api.json") },
  });
  page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForSelector(".sidebar");
  // The app's own light or dark, not Playwright's.
  await page.emulateMedia({ colorScheme: null });
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  // Everything pinned to its board (in no team: its key's blank), so each is a whole row there, with every column.
  await page.evaluate((ids) => localStorage.setItem("pinned-sessions", JSON.stringify({ "": ids })), Object.values(T).map((t) => t.id));
  // The page read its settings before the key was saved: again, with it.
  await page.reload();
  await page.waitForSelector(".sidebar");
  await page.evaluate(install);
  const scale = await page.evaluate(() => devicePixelRatio);
  const until = async (fn, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(25)) {
      const got = await fn().catch(() => null);
      if (got) return got;
    }
    return fn();
  };
  /**
   * Once what's measured next (`selector`'s elements) has stopped moving: fonts loaded, no popup waiting to be placed (Radix
   * holds one off the page till it is), no animation or transition that ends running on them or around them, and their boxes
   * the same two frames running (5 s at most).
   */
  const settled = (selector) =>
    page.evaluate(async (selector) => {
      await document.fonts.ready;
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const els = () => [...document.querySelectorAll(selector)];
      const moving = () =>
        [...document.querySelectorAll("[data-radix-popper-content-wrapper]")].some((w) => w.style.transform.includes("-200%")) ||
        document.getAnimations().some((a) => {
          const target = a.effect?.target;
          return a.playState === "running" && a.timeline === document.timeline && a.effect.getComputedTiming().endTime !== Infinity && els().some((el) => el.contains(target) || target?.contains(el));
        });
      const boxes = () => JSON.stringify(els().map((el) => el.getBoundingClientRect().toJSON()));
      let last = null;
      for (let still = 0, end = performance.now() + 5000; still < 2 && performance.now() < end; ) {
        await frame();
        const now = boxes();
        still = !moving() && now === last ? still + 1 : 0;
        last = now;
      }
    }, selector);
  /** A project's row in the sidebar (the No project row too), by its name. */
  const projectRow = (name) => page.locator(".tree .row", { has: page.locator(`.row-main > .label:text-is("${name}")`) });
  /** A task's row on the Kanban shown, in its Pinned, by its name: its first chat's. */
  const taskRow = (title) => page.locator(`.kanban .kanban-group[data-group="pinned"] .task-row[data-title="${title}"]`);
  const demoRow = projectRow("demo");
  const featureRow = taskRow(T.feature.title);
  /** The pointer off every row: in the main area, left of the Kanban's column (800 wide, in the middle), over no row of it. */
  const away = () => page.mouse.move(400, 600);
  /** A project's Kanban (No project's too), from its row in the sidebar. */
  const openKanban = async (name) => {
    await projectRow(name).locator(".row-main").click();
    await page.waitForFunction((t) => document.querySelector(".kanban .board-title")?.textContent === t, name === "No project" ? name : `${name}`);
  };
  // The task's agents (its other chat, its branches' first chats), oldest first, have no rows: each is a tab over its chat.
  const AGENT_TABS = { [T.tests.title]: "Agent 1", [T.api.title]: "Agent 2" };
  /** A chat, shown: its task, from its project's Kanban (No project's, for a chat in none), then its tab. */
  const show = async (t) => {
    const tab = AGENT_TABS[t.title];
    const title = tab ? T.plan.title : t.title;
    await openKanban(t.projectId === null ? "No project" : t.projectId === "p-notes" ? "Notes" : "demo");
    await openSession(page, title);
    await page.waitForFunction((t) => document.querySelector(".page-title .bar-title")?.textContent === t, title);
    if (tab) await page.locator(`.main-header .main-tab-item[data-place="${tab}"] .main-tab`).click();
    await page.locator(`.main-header .main-tab-item.selected[data-place="${tab ?? "Main agent"}"]`).waitFor();
  };
  /** The tooltips shown on hovering it: away and back again, a few times, as one doesn't always open at once. */
  /** `locator`'s tooltip, hovered; `within`, hovered first, for a button that shows only while its row is. */
  const tip = async (locator, within) => {
    for (let i = 0; i < 4; i++) {
      await away();
      // The one shown before gone (the pointer away closes it), so the one waited for is this one.
      await page.locator(".tooltip").first().waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
      if (within) await within.hover({ force: true });
      await locator.hover({ force: true });
      if (await page.locator(".tooltip").first().waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
    }
    await settled(".tooltip");
    return page.evaluate(tooltips);
  };
  const menu = async (open, closed = ".menu") => {
    await open();
    await page.locator(".menu .menu-item").first().waitFor();
    await settled(".menu");
    const got = await page.evaluate(menus);
    await page.keyboard.press("Escape");
    await page.locator(closed).waitFor({ state: "detached" });
    return got;
  };
  // The app opens on the first project's Kanban: its tasks' next steps and line counts, once its worktrees' status is read.
  await until(async () => (await page.locator(".kanban .task-row .row-pr").count()) >= 1, 20000);
  // Replies in progress, long enough to last the checks: a task's other chat's and a branch's agent's, both its agents, so
  // both the task's on the Kanban: its dot.
  for (const t of [T.tests, T.api]) {
    await show(t);
    await page.fill(".thread-composer textarea", "lorem ".repeat(6000));
    await page.press(".thread-composer textarea", "Enter");
    await page.waitForSelector('button[aria-label="Stop"]');
  }
  // A newer version of the app, ready: the update button, over Settings.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send("update:changed", { version: "9.9.9", downloaded: true }));
  await page.locator(".sidebar-bottom .update-button").waitFor();
  // The task's own chat is shown.
  await show(T.plan);
  await page.locator(".main-header .main-tab-add").waitFor();

  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => window.api.setTheme(t), theme);
    await page.waitForFunction((dark) => matchMedia("(prefers-color-scheme: dark)").matches === dark, theme === "dark");
    await away();
    await settled(".sidebar .row, .sidebar-head, .sidebar-bottom");

    // ---- the sidebar
    checkSidebar(theme, await page.evaluate(sidebarRows));

    // ---- the Kanban's task rows and its cards, its project's row clicked; then the task's chat again
    await openKanban("demo");
    // Its agents' replies going: the task Working (its dot Beacon).
    await until(async () => (await page.evaluate((title) => document.querySelector(`.kanban .card-session[data-title="${title}"]`)?.dataset.status, T.plan.title)) === "working");
    await away();
    await settled(".kanban .card, .kanban .task-row, .kanban .kanban-heading");
    checkKanban(theme, await page.evaluate(kanbanRows));
    checkCards(theme, await page.evaluate(cards));
    await show(T.plan);

    // ---- the header, with the column beside the chat open and closed
    for (let i = 0; i < 2; i++) {
      const open = (await page.locator(".side-tabs").count()) > 0;
      checkBars(theme, await page.evaluate(bars), open);
      await page.locator('button[aria-label="Side panel"]').click();
      await page.locator(".side-tabs").waitFor({ state: open ? "detached" : "attached", timeout: 5000 }).catch(() => {});
      await settled(".page-title, .main-header, .side-tabs");
    }

    // ---- tooltips: a button's (a project's New session +), a toggle's keys (the side panel's)
    const withPlus = page.locator('.tree .row:has(button[aria-label="New session"])').first();
    checkTips(theme, "a project's New session +", await tip(withPlus.locator('button[aria-label="New session"]'), withPlus));
    checkTips(theme, "the side panel toggle", await tip(page.locator('button[aria-label="Side panel"]')));
    await away();

    // ---- menus: the board's ⋯, a task's right-click menu (on the Kanban), a project's ⋯
    await openKanban("demo");
    checkMenu(theme, "the board's ⋯ menu", await menu(() => page.locator(".board-more").click()));
    checkMenu(theme, "a task's right-click menu", await menu(() => featureRow.click({ button: "right" })));
    checkMenu(
      theme,
      "a project's ⋯ menu",
      await menu(async () => {
        // Playwright never finds the row still enough to hover here: hovered anyway, its ⋯ shows.
        await demoRow.hover({ force: true });
        await demoRow.locator('button[aria-label="More"]').click({ force: true });
      }),
    );
    await away();

    // ---- renaming in place: a task's name, on the Kanban, a project's; the text where the name was
    for (const [name, target] of [
      ["a task", taskRow(T.plan.title)],
      ["a project", demoRow],
    ]) {
      const before = await target.evaluate((r) => ({ left: window.__align.text(r.querySelector(".label")).left, row: window.__align.box(r) }));
      // Inside the input's borders (24 tall, in the row's middle: 11 over and under it), on the screen's pixels: a row off them
      // loses one.
      const top = Math.ceil(before.row.cy - 11);
      const strip = { x: Math.round(before.left) + 1, y: top, width: 14, height: Math.floor(before.row.cy + 11) - top };
      const inkBefore = await inkOf(strip);
      if (process.env.ALIGN_DEBUG) fs.writeFileSync(path.join(TMP, `align-${theme}-${name.replace(" ", "-")}-before.png`), Buffer.from(await capture({ x: Math.max(0, strip.x - 60), y: strip.y - 20, width: 300, height: strip.height + 40 }), "base64")), console.log("DEBUG", name, JSON.stringify({ before, strip }));
      await target.click({ button: "right" });
      await page.locator(".menu .menu-item").first().waitFor();
      await page.keyboard.press("r");
      const input = page.locator(".row-input");
      await input.waitFor();
      // Its text is selected as it opens: unselected, only the letters are ink.
      const selected = (all) => input.evaluate((el, all) => el === document.activeElement && el.selectionEnd === el.value.length && el.selectionStart === (all ? 0 : el.value.length), all);
      await until(() => selected(true), 3000);
      await page.keyboard.press("End");
      await until(() => selected(false), 3000);
      await settled(".row-input");
      const textLeft = await input.evaluate((el) => el.getBoundingClientRect().left + parseFloat(getComputedStyle(el).borderLeftWidth) + parseFloat(getComputedStyle(el).paddingLeft));
      const inkDuring = await inkOf(strip);
      // On the same screen pixels.
      const off = offBy([
        ["left", textLeft, before.left],
        ["ink's top", inkDuring.top, inkBefore.top, 0],
        ["ink's bottom", inkDuring.bottom, inkBefore.bottom, 0],
      ]);
      check(inkBefore.top >= 0 && off.length === 0, `${theme}: renaming ${name}, its name stays where it was`, { off, inkBefore, inkDuring });
      await page.keyboard.press("Escape");
      await input.waitFor({ state: "detached" });
    }

    // ---- the Kanban's box on the task's worktree (its project's row opening the Kanban, the worktree picked in the box): other
    // agents' chats there to go on with
    await openKanban("demo");
    await page.locator(".kanban .new-chat").waitFor({ timeout: 5000 });
    await page.click('.kanban .new-chat button[aria-label="Worktree"]');
    await page.getByRole("option", { name: "task", exact: true }).click();
    await page.locator(".new-chat-agent").first().waitFor({ timeout: 15000 });
    await settled(".new-chat-agents, .new-chat .composer");
    checkNewChat(theme, await page.evaluate(newChat));
    await show(T.plan);

    // ---- a confirmation: deleting a worktree, from its task's row on the Kanban, on whole pixels, its buttons' borders crisp
    await openKanban("demo");
    await taskRow(T.fresh.title).click({ button: "right" });
    await page.locator(".menu .menu-item").first().waitFor();
    await page.keyboard.press("d");
    await page.locator(".alert").waitFor();
    await settled(".alert");
    const { alert: confirm } = await page.evaluate(dialogs);
    const border = await crispTop(confirm.buttons[0], scale);
    check(offPixels([["dialog", confirm.box], ...confirm.buttons.map((b, i) => [`button ${i}`, b, "yh"])]).length === 0 && border.crisp, `${theme}: a confirmation is on whole pixels, its buttons' borders crisp`, { box: confirm.box, border });
    await page.keyboard.press("Escape");
    await page.locator(".alert").waitFor({ state: "detached" });

    // ---- Settings: Providers and connecting one, closed chats, a project's
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    await page.locator(".page.settings").waitFor();
    // It opens where it was left: Providers first.
    await page.locator(".settings-nav-item", { hasText: "Providers" }).click();
    await settled(".page.settings, .settings-nav-item, .settings-section");
    checkSettings(theme, "providers", (await page.evaluate(dialogs)).settings);
    await page.locator(".connect-another").click();
    await page.locator(".connect-list .menu-item", { hasText: "Amazon Bedrock" }).click();
    await page.locator(".connect-method").first().waitFor();
    await settled(".page.settings, .connect-head, .connect-method");
    checkSettings(theme, "signing in to a provider", (await page.evaluate(dialogs)).settings);
    await page.locator('.connect-head button[aria-label="Back to providers"]').click();
    await page.locator('.connect-list .command-search button[aria-label="Cancel"]').click();
    await page.locator(".settings-nav-item", { hasText: "Archived sidebar items" }).click();
    await page.locator(".settings-page:not([data-state=inactive]) .archived li").first().waitFor();
    checkSettings(theme, "archived sidebar items", (await page.evaluate(dialogs)).settings);
    const gaps = await page.locator('.page.settings [data-section="archived"] li:not(.empty)').evaluateAll((rows) => rows.map((row) => {
      const title = document.createRange();
      title.selectNodeContents(row.querySelector(".label"));
      return row.querySelector('svg[role="img"]').getBoundingClientRect().left - title.getBoundingClientRect().right;
    }));
    check(gaps.length > 0 && gaps.every((gap) => Math.abs(gap - 6) <= NEAR), `${theme} archived sidebar icons sit six pixels after the text, not by the worktree`, gaps);
    await checkCrumbSpacing(page.locator('.page.settings [data-section="archived"] .where > .crumb-sep'), `${theme} closed chat location`, check, 10);
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
    // Open Project settings with S in the project's context menu.
    await page.locator(".tree .row", { has: page.locator('.row-main > .label:text-is("demo")') }).click({ button: "right" });
    await page.locator('[role="menu"]').waitFor();
    await page.keyboard.press("s");
    await followProjectLink(page, "demo");
    await page.locator('.page.project-settings .settings-page [data-setting="Environment variables"] .setting-list li').first().waitFor();
    checkProjectSettings(theme, await page.evaluate(projectSettings));
    await page.keyboard.press("Escape");
    await closeSettingsAfterProject(page);
  }

  // ---- at an odd window size, dialogs are still on whole pixels, their edges crisp
  // The page its new size once the window is.
  const size = () => page.evaluate(() => `${innerWidth}×${innerHeight}`);
  const before = await size();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1401, 901));
  await until(async () => (await size()) !== before, 5000);
  await openKanban("demo");
  await taskRow(T.fresh.title).click({ button: "right" });
  await page.locator(".menu .menu-item").first().waitFor();
  await page.keyboard.press("d");
  await page.locator(".alert").waitFor();
  await settled(".alert");
  const { alert: odd } = await page.evaluate(dialogs);
  const oddBorder = await crispTop(odd.buttons[0], scale);
  check(offPixels([["dialog", odd.box]]).length === 0 && oddBorder.crisp, "a confirmation in a window of odd size is on whole pixels, its buttons' borders crisp", { box: odd.box, oddBorder });
  await page.keyboard.press("Escape");
  await page.locator(".alert").waitFor({ state: "detached" });
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await page.locator(".page.settings").waitFor();
  await settled(".page.settings");
  const { settings: oddSettings } = await page.evaluate(dialogs);
  check(offPixels([["page", oddSettings.box]]).length === 0, "so is Settings", oddSettings.box);
  await page.keyboard.press("Escape");

  check(errors.length === 0, "no errors in the page", errors);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch(async (err) => {
  console.error(err);
  await app?.close().catch(() => {});
  process.exit(1);
});
