// Loaded by speed.js. Use the real app and its read path, with a local Supabase stand-in, in a separate data directory.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID: id } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const { fakeCloud } = require("../fakes/cloud");
const { TMP } = require("./scratch");
const { STATUS_FIRST } = require("../../dist/shared/labels");

const turns = 12;
function seed(me, sam, team) {
  const project = id();
  const device = id();
  const tasks = ["Checkout", "Receipt", "Login", "Welcome", "Cart", "Account", "Support", "Landing", "Search", "Catalog"].map((title, i) => {
    const at = new Date(Date.now() - (i + 1) * 60_000).toISOString();
    return {
      id: id(), org_id: team, project_id: project, creator_id: i < 4 ? sam : me, device_id: device,
      title, status: "ready", updated_at: at, created_at: at, deleted_at: null, rank: null,
    };
  });
  const messages = tasks.flatMap((task) => Array.from({ length: turns * 2 }, (_, seq) => {
    const user = seq % 2 === 0;
    const step = Math.floor(seq / 2) + 1;
    const text = user ? `Check step ${step} of ${task.title}.` : `${task.title} passed check ${step}.`;
    return {
      id: id(), chat_id: task.id, seq, role: user ? "user" : "assistant", sender_id: user ? task.creator_id : null,
      parts: [{ type: "text", text }], done: true, created_at: task.created_at,
    };
  }));
  return {
    profiles: [{ id: me, display_name: "Priya Shah" }, { id: sam, display_name: "Sam Rivera" }],
    orgs: [{ id: team, name: "Studio" }],
    org_members: [{ org_id: team, user_id: me, role: "member" }, { org_id: team, user_id: sam, role: "owner" }],
    projects: [{ id: project, org_id: team, repo: "github.com/acme/demo", name: "Demo", removed_at: null }],
    tasks,
    task_chats: tasks.map(({ id, title }) => ({ id, task_id: id, title, kind: "manager", ordinal: 0 })),
    messages,
  };
}

// In the page, before any task is opened. Sample frames, not mutations within a single commit. A new heading
// with an empty transcript or the previous task's reply is a flash even if the overall time is within budget.
function watchFrames(turns) {
  window.blankChats = new Set();
  window.transcriptShown = (title) => {
    const chat = document.querySelector(".remote-task");
    if (chat?.dataset.title !== title) return false;
    const messages = chat.querySelector(".messages:not([hidden])");
    const replies = messages?.querySelectorAll(".reply");
    return replies?.length === turns && replies[turns - 1].textContent === `${title} passed check ${turns}.`
      && messages.clientHeight > 0 && messages.scrollHeight - messages.clientHeight - messages.scrollTop <= 1;
  };
  const frame = () => {
    const chat = document.querySelector(".remote-task");
    if (chat && !window.transcriptShown(chat.dataset.title)) window.blankChats.add(chat.dataset.title);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

async function fixture() {
  const me = id();
  const team = id();
  const data = fs.mkdtempSync(path.join(TMP, "teammate-speed-"));
  const bin = path.join(data, "bin");
  fs.mkdirSync(bin);
  for (const tool of ["git", "gh"]) fs.writeFileSync(path.join(bin, tool), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const rows = seed(me, id(), team);
  const waiting = new Set(rows.tasks.slice(0, 8).map((t) => t.id));
  const [older, oldest] = rows.tasks.slice(8);
  let readOlder = false;
  let slow = false;
  const cloud = await fakeCloud(rows, {
    realtime: true,
    beforeRead(url) {
      if (url.pathname !== "/rest/v1/messages") return;
      // Even a fast loopback connection must not make a click-time read look like a local cache hit.
      if (slow) return sleep(1200);
      if ([older, oldest].some((task) => url.searchParams.get("chat_id")?.includes(task.id))) readOlder = true;
      for (const task of waiting) if (url.searchParams.get("chat_id")?.includes(task)) waiting.delete(task);
    },
  });
  cloud.signIn(data, me);
  fs.writeFileSync(path.join(data, "team.json"), JSON.stringify({ current: team }));
  fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify([{ id: "no-project", name: "No project" }]));
  const env = {
    ...process.env, HOME: data, VOID_DATA_DIR: data, PATH: `${bin}:${process.env.PATH}`,
    VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key",
  };
  async function time({ page, clickOn, timed, idle }, check, within) {
    const project = page.locator('.tree .row-main:has(.label:text-is("Demo"))');
    await project.click();
    const expand = page.locator('.tree .row-expand[aria-description="Demo"]');
    if (await expand.getAttribute("aria-expanded") !== "true") await expand.click();
    const board = (title) => page.locator(`.kanban .task-row[data-title="${title}"]`);
    const sidebarRow = (title) => page.locator(`.project-tasks .row[data-title="${title}"]`);
    const sidebar = (title) => sidebarRow(title).locator(".row-main");
    await board(rows.tasks[0].title).waitFor();
    const deadline = Date.now() + 10_000;
    while (waiting.size && Date.now() < deadline) await sleep(50);
    check(!waiting.size && !readOlder, "only the eight most recent remote transcripts requested before any session is opened", [...waiting]);
    await idle();
    slow = true;
    await page.evaluate(watchFrames, turns);
    const open = async (row, title) => {
      const ms = await timed(await clickOn(row(title)), (title) => window.transcriptShown(title), title);
      await idle();
      return ms;
    };
    const first = [];
    const switches = [];
    const own = rows.tasks.slice(4, 8);
    for (const { title } of rows.tasks.slice(0, 4)) {
      if (first.length) await project.click();
      first.push(await open(board, title));
    }
    for (const { title } of own) switches.push(await open(sidebar, title));
    within("a teammate's chat opened from the board for the first time, last reply shown", first);
    within("switching between your other computer's chats in the sidebar, last reply shown", switches);
    // Intentional cold misses. The old page stays usable, and picking a different session cancels the first navigation.
    await sidebar(older.title).click();
    const opening = sidebarRow(older.title);
    const spinner = opening.locator('.row-mark [aria-label="Opening session"]');
    const more = opening.locator(".row-end .row-buttons button");
    await spinner.waitFor({ state: "visible", timeout: 4000 });
    const [status, title, menu] = await Promise.all([spinner.boundingBox(), opening.locator(".row-main > .label").boundingBox(), more.isVisible()]);
    check(status && title && (!STATUS_FIRST ? title.x + title.width <= status.x && !menu : status.x + status.width <= title.x),
      "the hovered row shows the opening indicator where its status goes, its ⋯ waiting if that's its place", { status, title, menu });
    check(await page.evaluate((title) => window.transcriptShown(title), own.at(-1).title), "a cold read keeps the current transcript visible");
    await sidebar(own[0].title).click();
    await page.waitForFunction((title) => window.transcriptShown(title), own[0].title);
    await sidebar(oldest.title).click();
    await page.waitForFunction((title) => window.transcriptShown(title), oldest.title, { timeout: 5000 });
    check(await page.evaluate((title) => window.transcriptShown(title), oldest.title), "an older read cannot replace a later selection");
    const flashes = await page.evaluate(() => [...window.blankChats]);
    check(!flashes.length, "no empty or stale frame when opening or switching remote chats", flashes);
  }
  return { env, time, close: cloud.close };
}

module.exports = { fixture };
