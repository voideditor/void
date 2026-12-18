// While agents are running, Caffeinate or Don’t caffeinate (docs/design.md, Settings; main/caffeinate.ts): Settings ›
// Toggles' dropdown, at Caffeinate at first (nothing saved), its row right after Interrupt review bots. At Caffeinate, the Mac
// doesn't sleep on its own while an agent's at work (macOS lists the app's process holding a NoIdleSleepAssertion, as
// `caffeinate` holds one), and may as soon as none is: a reply going (a command it waits on), but not while it waits on the
// user (a command to allow); a background agent its reply left going. Set to Don’t caffeinate while one works, let go at
// once, and then an agent at work keeps nothing awake; to Caffeinate while one works, held at once. Saved: Don’t caffeinate
// still as the app opens again. Replies come from the mock model (--mock-ai).
// macOS only: pmset says what keeps it awake.
// Usage: node e2e/caffeinate.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "caffeinate");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");
const SAVED = path.join(DATA, "caffeinate.json");
const LABEL = "While agents are running";
const ON = "Caffeinate";
const OFF = "Don’t caffeinate";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 10000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(25);
  }
  return got;
}
/** Whether `fn` stays false for `ms`, looked at throughout: what's checked is that nothing comes. */
async function stays(fn, ms = 1000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await fn()) return false;
  return true;
}

if (process.platform !== "darwin") {
  console.log("skip: pmset, which says what keeps the computer awake, is macOS's");
  process.exit(0);
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), BIN, MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", mode: "legacy", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
const saved = () => (fs.existsSync(SAVED) ? JSON.parse(fs.readFileSync(SAVED, "utf8")) : null);
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;

/** Whether macOS lists the process `pid` keeping the computer from sleeping on its own (`caffeinate`'s, or Electron's power save blocker's). */
const awake = (pid) => execFileSync("pmset", ["-g", "assertions"], { encoding: "utf8" }).split("\n").some((line) => line.includes(`pid ${pid}(`) && /NoIdleSleepAssertion|PreventUserIdleSystemSleep/.test(line));

const logs = [];
async function launch() {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA } });
  const page = await app.firstWindow();
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  page.on("console", (m) => m.type() === "error" && logs.push(`[error] ${m.text()}`));
  await page.waitForSelector(".sidebar .row");
  return { app, page, pid: app.process().pid };
}

(async () => {
  let { app, page, pid } = await launch();
  const held = () => awake(pid);
  const state = () => page.evaluate(() => window.api.getState());
  const replying = async () => (await state()).replying.includes(CHAT);
  const openChat = async () => {
    const box = page.locator(".thread-composer textarea");
    if (!(await box.isVisible())) await page.locator('.kanban .task-row[data-title="Work"]').click();
    await box.waitFor();
  };
  const send = async (text) => {
    await page.fill(".thread-composer textarea", text);
    await page.press(".thread-composer textarea", "Enter");
    await until(replying);
  };
  const stop = async () => {
    await page.evaluate((id) => window.api.stopReply(id), CHAT);
    await until(async () => !(await replying()));
  };
  /** Settings › Toggles: its dropdown, what it's set to and its list's `name` picked. */
  const openToggles = async () => {
    await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
    await page.locator(".page.settings").waitFor();
    await page.locator(".settings-nav").getByRole("button", { name: "Toggles", exact: true }).click();
    const picker = page.locator(`.page.settings .setting-choice button.pill[aria-label="${LABEL}"]`);
    await picker.waitFor();
    return {
      shown: () => picker.locator(".pill-label").innerText(),
      pick: async (name) => {
        await picker.click();
        await page.getByRole("option", { name, exact: true }).click();
      },
    };
  };
  const closeSettings = async () => {
    await page.click(".page-back");
    await page.locator(".page.settings").waitFor({ state: "detached" });
  };

  // ---- at Caffeinate at first (nothing saved): a dropdown in Settings › Toggles, right after Interrupt review bots
  check((await page.evaluate(() => window.api.getCaffeinate())) === true && saved() === null, "on at first, nothing saved");
  let caffeinate = await openToggles();
  const labels = await page.locator('.settings-page [data-section="configurations"] .setting > span:first-child').allInnerTexts();
  const listed = await (async () => {
    await page.locator(`.page.settings button.pill[aria-label="${LABEL}"]`).click();
    const options = await page.locator('[role="option"] .label').allInnerTexts();
    const marked = await page.locator('[role="option"]:has(.menu-default) .label').allInnerTexts();
    await page.keyboard.press("Escape");
    return { options, marked };
  })();
  check(
    (await caffeinate.shown()) === ON && JSON.stringify(listed) === JSON.stringify({ options: [ON, OFF], marked: [ON] }) && labels.indexOf(LABEL) === labels.indexOf("Interrupt review bots") + 1,
    `Settings › Toggles › ${LABEL}: a dropdown at ${ON}, its list ${ON} (Default) and ${OFF}, its row right after Interrupt review bots`,
    { labels, listed },
  );
  await closeSettings();

  // ---- a reply at work (a command it waits on): the Mac kept awake; let go once its reply's stopped
  await openChat();
  check(!held(), "nothing at work: nothing kept awake");
  await send(tool("bash", { command: "sleep 30.4481" }));
  check(!!(await until(held)) && (await replying()), "a reply at work (a command it waits on): the Mac kept awake (the app's NoIdleSleepAssertion)");
  await stop();
  check(!!(await until(() => !held())) && (await stays(held)), "its reply stopped, nothing at work: let go");

  // ---- a reply waiting on the user (a command to allow): let go while it waits; allowed, held again as its command runs
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, false]);
  await send(tool("bash", { command: "sleep 30.4482" }));
  const asked = await until(async () => (await state()).requests.find((r) => r.threadId === CHAT));
  check(!!asked && (await replying()) && !!(await until(() => !held())) && (await stays(held)), "a reply waiting on the user to allow a command: let go", asked);
  await page.evaluate((id) => window.api.answerRequest(id, true), asked.id);
  check(!!(await until(held)), "allowed, its command running: held again");
  await stop();
  check(!!(await until(() => !held())), "stopped: let go");
  await page.evaluate(([id, on]) => window.api.setChatSettings(id, { autoApprove: on }), [CHAT, true]);

  // ---- a background agent its reply left going: held till it's stopped
  await send(tool("start_background_agent", { title: "Wait a while", prompt: tool("bash", { command: "sleep 30.4483" }) }));
  const left = await until(async () => {
    const now = await state();
    return !now.replying.includes(CHAT) && (now.subagents[CHAT] ?? 0) === 1 && now;
  }, 20000);
  check(!!left && held() && (await stays(() => !held())), "its reply ended, a background agent still at work: still held", left && { subagents: left.subagents, held: held() });
  const agent = left && left.work[CHAT].find((w) => w.kind === "agent" && w.endedAt === null);
  await page.evaluate(({ chat, id }) => window.api.stopTask(chat, id), { chat: CHAT, id: agent?.id });
  check(!!(await until(() => !held())), "the background agent stopped: let go");

  // ---- set to Don’t caffeinate as a reply works: let go at once, and saved so; then a reply at work keeps nothing awake
  await send(tool("bash", { command: "sleep 30.4484" }));
  await until(held);
  caffeinate = await openToggles();
  await caffeinate.pick(OFF);
  check(!!(await until(() => !held())) && (await replying()) && (await caffeinate.shown()) === OFF, `${OFF} picked as a reply works: let go at once`);
  check(!!(await until(() => saved()?.on === false)), "and saved so", saved());
  await closeSettings();
  await stop();
  await send(tool("bash", { command: "sleep 30.4485" }));
  check((await replying()) && (await stays(held)), `at ${OFF}: a reply at work keeps nothing awake`);

  // ---- set to Caffeinate as one works: held at once, and saved so; Don’t caffeinate again: let go
  caffeinate = await openToggles();
  await caffeinate.pick(ON);
  check(!!(await until(held)) && (await caffeinate.shown()) === ON, `${ON} picked as a reply works: held at once`);
  check(!!(await until(() => saved()?.on === true)), "and saved so", saved());
  await caffeinate.pick(OFF);
  check(!!(await until(() => !held())) && !!(await until(() => saved()?.on === false)), `${OFF} again: let go, and saved so`, saved());
  await closeSettings();
  await stop();

  // ---- saved: Don’t caffeinate still as the app opens again, an agent at work keeping nothing awake
  await app.close();
  ({ app, page, pid } = await launch());
  check((await page.evaluate(() => window.api.getCaffeinate())) === false, "opened again: off, as saved");
  caffeinate = await openToggles();
  check((await caffeinate.shown()) === OFF, `its dropdown at ${OFF}`);
  await closeSettings();
  await openChat();
  await send(tool("bash", { command: "sleep 30.4486" }));
  check((await replying()) && (await stays(held)), "a reply at work: nothing kept awake");
  await stop();

  check(logs.length === 0, "no errors in the page", logs);
  await app.close();
  console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
