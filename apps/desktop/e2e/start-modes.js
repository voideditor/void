// The view new chats start in (docs/design.md, Settings; Settings › Toggles): each kind's default, Chat view or Spec
// view, picked as a chat's is: Swarm Managers' Spec view at first (none saved), agents' and reviewers' Chat view. A task sent
// from its board's box starts in Spec; an agent added (+), a branch's agent (start_branch) and a reviewer (start_reviewer) in
// Chat. Each default picked the other way (kept in chat-settings.json), the next of its kind starts the other way. Driven
// through the built app, hidden, with --mock-ai.
// Usage: node e2e/start-modes.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "start-modes");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "demo-task");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), REPO, BIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
git(REPO, "worktree", "add", "-qb", "task", TASK);
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
// No mode saved: each kind starts as it does at first.
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const at = Date.now() - 30 * 60_000;
// A task whose Swarm Manager is in Chat mode: what it's sent ("/tool …") the mock does, making its branches and reviewers.
const ROOT = "aaaaaaaa-0000-4000-8000-000000000001";
fs.writeFileSync(
  path.join(DATA, "threads", `${ROOT}.json`),
  JSON.stringify({
    id: ROOT,
    projectId: "p-demo",
    worktreePath: TASK,
    worktreeLabel: "task",
    title: "Write the notes",
    createdAt: at,
    updatedAt: at,
    readAt: at,
    model: "claude-sonnet-5-5",
    mode: "legacy",
    messages: [
      { id: "m-1", role: "user", text: "[text 1] Write the notes", createdAt: at },
      { id: "r-1", role: "assistant", text: "Done.", createdAt: at },
    ],
  }),
);
const saved = () =>
  fs
    .readdirSync(path.join(DATA, "threads"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", f), "utf8")));
const settings = () => JSON.parse(fs.readFileSync(path.join(DATA, "chat-settings.json"), "utf8"));

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  const logs = [];
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.waitForSelector(".sidebar");
  await page.evaluate(() => window.api.saveApiKey("anthropic", "sk-ant-e2e-fake-key-ABCD"));
  const until = async (fn, ms = 20000) => {
    const end = Date.now() + ms;
    let got;
    while (Date.now() < end) {
      got = await fn();
      if (got) return got;
      await sleep(25);
    }
    return got;
  };
  const LABELS = ["Swarm Manager default", "Agent default", "Reviewer default"];
  const pillOf = (label) => page.locator(`.page.settings [data-section="configurations"] .setting-choice .pill[aria-label="${label}"]`);
  /** Settings › Toggles: each kind's default, Spec view (true) or Chat view, as its pill says. */
  const defaults = async () => Promise.all(LABELS.map(async (label) => (await pillOf(label).locator(".pill-label").innerText().catch(() => null)) === "Spec view"));
  const openToggles = async () => {
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    await page.locator(".page.settings .settings-nav-item", { hasText: /^Toggles$/ }).click();
    await pillOf(LABELS[0]).waitFor({ timeout: 5000 });
  };
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };
  const openBoard = async () => {
    await page.locator(".tree .row-main", { hasText: "demo" }).click();
    await page.locator(".kanban .composer textarea").waitFor();
  };
  /** A task sent from the board's box: its chat, as saved. */
  const sendTask = async (text) => {
    await openBoard();
    await page.fill(".kanban .composer textarea", text);
    await page.press(".kanban .composer textarea", "Enter");
    return until(() => saved().find((t) => !t.role && t.messages[0]?.text.endsWith(text)));
  };
  /** The view its pill says, under the chat's input box ("Chat view" or "Spec view"). */
  const modeShows = () => page.locator('.thread-composer .pill[aria-label="Mode"]:visible .pill-label').innerText().catch(() => null);
  const openNotes = async () => {
    await openBoard();
    await page.locator('.kanban .task-row[data-title="Write the notes"]').click();
    await page.locator(".page-title .crumb").waitFor({ timeout: 15000 });
  };
  /**
   * The Swarm Manager told to make something ("/tool …", which the mock does); what it made, saved. Once nothing's replying:
   * a branch's agent ending as it's told would have its report come in just after, and the mock answers only the last message.
   */
  const tell = async (text, made) => {
    await until(() => page.evaluate(() => window.api.getState().then((s) => s.replying.length === 0)), 30000);
    await page.locator(".main-header .main-tab", { hasText: "Swarm Manager" }).click();
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    return until(() => saved().find(made));
  };
  /** An agent added with +: as saved (the task's agent that wasn't there before), and its mode's pill. */
  const addAgent = async () => {
    const had = new Set(saved().map((t) => t.id));
    await page.locator('.main-header button[aria-label="New agent"]').click();
    const made = await until(() => saved().find((t) => !had.has(t.id) && t.role === "agent" && !t.making));
    const shows = await until(async () => (await modeShows()) ?? null, 5000);
    return { mode: made?.mode, shows };
  };

  // ---- at first: Swarm Managers start in Spec, agents and reviewers in Chat
  await openToggles();
  const first = await defaults();
  // Each a pill at its row's right, as a chat's mode is; its list, Chat view and Spec view, lined up with its right.
  await pillOf(LABELS[0]).click();
  await page.locator(".select-menu").waitFor();
  // Each option's name, whether it's picked, and whether its list says Default by it.
  const modes = await page.locator(".select-menu .menu-item").evaluateAll((els) => els.map((el) => [el.querySelector(".label").innerText.trim(), el.dataset.state === "checked", !!el.querySelector(".menu-default")]));
  const lined = await page.evaluate((label) => {
    const pill = document.querySelector(`.page.settings .pill[aria-label="${label}"]`).getBoundingClientRect();
    const row = document.querySelector(`.page.settings .pill[aria-label="${label}"]`).closest(".setting").getBoundingClientRect();
    const list = document.querySelector(".select-menu").getBoundingClientRect();
    return { pillAtRight: Math.round(row.right - pill.right), listAtRight: Math.round(pill.right - list.right) };
  }, LABELS[0]);
  await page.keyboard.press("Escape");
  await page.locator(".select-menu").waitFor({ state: "detached" });
  check(
    same(first, [true, false, false]) && same(modes, [["Chat view", false, false], ["Spec view", true, true]]) && lined.pillAtRight === 0 && lined.listAtRight === 0,
    "Settings › Toggles: Swarm Manager default Spec view, Agent default and Reviewer default Chat view, each a pill at its row's right, its list Chat view and Spec view (Default), lined up with its right",
    { first, modes, lined },
  );
  await closeSettings();

  const task = await sendTask("Plan the launch");
  const taskShows = await until(async () => ((await modeShows()) === "Spec view" ? "Spec view" : null), 10000);
  check(task?.mode === "spec" && taskShows === "Spec view", "a task sent from the box: its Swarm Manager in Spec mode, its pill on Spec view", { mode: task?.mode, shows: await modeShows() });

  await openNotes();
  const agent1 = await addAgent();
  check(agent1.mode === "legacy" && agent1.shows === "Chat view", "an agent added (+): in Chat mode", agent1);
  const branch1 = await tell('/tool start_branch {"title":"Draft the intro","prompt":"Draft the intro."}', (t) => t.role === "agent" && t.title === "Draft the intro");
  check(branch1?.mode === "legacy", "a branch's agent (start_branch): in Chat mode", branch1 && { mode: branch1.mode });
  const reviewer1 = await tell('/tool start_reviewer {"instructions":"Check the notes read well."}', (t) => t.role === "reviewer");
  check(reviewer1?.mode === "legacy", "a reviewer (start_reviewer): in Chat mode", reviewer1 && { mode: reviewer1.mode });

  // ---- each default picked the other way: kept, and the next of each kind starts the other way
  await openToggles();
  for (const label of LABELS) {
    await pillOf(label).click();
    await page.locator('.select-menu .menu-item:not([data-state="checked"])').click();
    await page.locator(".select-menu").waitFor({ state: "detached" });
  }
  const turned = await until(async () => {
    const now = await defaults();
    return same(now, [false, true, true]) && now;
  }, 3000);
  const kept = await until(() => {
    const s = settings().startInSpec;
    return s?.manager === false && s.agent === true && s.reviewer === true && s;
  }, 3000);
  check(!!turned && !!kept, "each picked the other way: kept (chat-settings.json)", { turned, kept: settings().startInSpec });
  await closeSettings();

  await openNotes();
  const agent2 = await addAgent();
  check(agent2.mode === "spec" && agent2.shows === "Spec view", "then an agent added (+): in Spec mode", agent2);
  const branch2 = await tell('/tool start_branch {"title":"Draft the outro","prompt":"Draft the outro."}', (t) => t.role === "agent" && t.title === "Draft the outro");
  check(branch2?.mode === "spec", "a branch's agent (start_branch): in Spec mode", branch2 && { mode: branch2.mode });
  const reviewer2 = await tell('/tool start_reviewer {"instructions":"Check the outro reads well."}', (t) => t.role === "reviewer" && t.id !== reviewer1?.id);
  check(reviewer2?.mode === "spec", "a reviewer (start_reviewer): in Spec mode", reviewer2 && { mode: reviewer2.mode });
  const task2 = await sendTask("Ship the launch");
  const task2Shows = await until(async () => ((await modeShows()) === "Chat view" ? "Chat view" : null), 10000);
  check(task2?.mode === "legacy" && task2Shows === "Chat view", "a task sent from the box: its Swarm Manager in Chat mode", { mode: task2?.mode, shows: await modeShows() });

  check(logs.length === 0, "no errors", logs);
  await app.close();
  console.log(failures === 0 ? "\nall passed" : `\n${failures} failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
