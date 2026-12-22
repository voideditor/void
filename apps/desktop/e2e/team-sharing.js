// Team sharing, its owners' call for everyone in the team (main/sharing.ts, main/teamSharing.ts; docs/design.md, Sharing;
// the user's call, Dec 21: "Who decides ... yes this sounds good"), against the stand-in cloud with the switch
// (e2e/fakes/cloud.js, as supabase/migrations' team_sharing). A team that shares: the user's session goes up and a
// teammate's is on the board. Settings › Team: its owner's switch, on; a team the user's only in shows Off where its switch
// would be. Turned off (asked first): the server's switch off, the user's session taken down, the teammate's no longer shown,
// and Analytics off. Turned on again (the Share dialog): the session goes up again, and Analytics stays off. Someone who
// isn't an owner inviting to a team that doesn't share is told only its owners can turn it on, and nothing changes.
// Drives the built app, hidden, with --mock-ai and scratch data.
// Usage: node e2e/team-sharing.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "team-sharing");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(HOME, ".void", "worktrees", "demo", "work");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function within(fn, timeout = 20000) {
  const start = Date.now();
  for (;;) {
    if (await fn()) return true;
    if (Date.now() - start > timeout) return false;
    await sleep(50);
  }
}

// ---- the cloud: Acme (the user's, Lee in it too, sharing, Lee's session on it) and Design (Lee's, the user in it, local only)
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, LEE, ACME, DESIGN, P_DEMO, LEE_DEVICE] = [1, 2, 11, 12, 21, 31].map(id);
const OWN = id(100);
const THEIRS = id(200);
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, { id: LEE, display_name: "Lee Park" }],
  devices: [{ id: LEE_DEVICE, user_id: LEE, install_id: "lee-mac" }],
  orgs: [{ id: ACME, name: "Acme", created_by: ME, sharing: true }, { id: DESIGN, name: "Design", created_by: LEE, sharing: false }],
  org_members: [
    { org_id: ACME, user_id: ME, role: "owner" }, { org_id: ACME, user_id: LEE, role: "member" },
    { org_id: DESIGN, user_id: LEE, role: "owner" }, { org_id: DESIGN, user_id: ME, role: "member" },
  ],
  projects: [{ id: P_DEMO, org_id: ACME, repo: "github.com/acme/demo", name: "demo", created_by: ME }],
  tasks: [{ id: THEIRS, org_id: ACME, project_id: P_DEMO, creator_id: LEE, device_id: LEE_DEVICE, title: "Lee’s pricing page", status: "working", branch: null, pr_number: null, pr_url: null, deleted_at: null, rank: null, created_at: ago(30), updated_at: ago(3) }],
  task_chats: [{ id: THEIRS, task_id: THEIRS, kind: "manager", ordinal: 0, title: "Lee’s pricing page", branch: null }],
  messages: [{ id: "theirs-1", chat_id: THEIRS, seq: 0, role: "user", parts: [{ type: "text", text: "Make a pricing page" }], done: true, created_at: ago(30) }],
};

// ---- a repository on GitHub (acme/demo), the user's session in it (shared, in a worktree of the app's own)
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, MAIN, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", "git@github.com:acme/demo.git"], ["worktree", "add", "-q", "-b", "work", REPO]]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "team.json"), JSON.stringify({ current: ACME }));
const at = Date.now() - 600_000;
fs.writeFileSync(path.join(DATA, "threads", `${OWN}.json`), JSON.stringify({
  id: OWN, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Make a dark mode toggle", createdAt: at, updatedAt: at, readAt: at, mode: "chat", visibility: "shared",
  messages: [{ id: "own-1", role: "user", text: "Make a dark mode toggle", createdAt: at }, { id: "own-2", role: "assistant", text: "Done.", createdAt: at }],
}));
const analyticsOff = () => JSON.parse(fs.readFileSync(path.join(DATA, "analytics.json"), "utf8")).privacy === true;

(async () => {
  const cloud = await fakeCloud(SEED);
  // Its teams as the seed has them: their owners' switches, not this sign-in's.
  cloud.signIn(DATA, ME, { sharing: false });
  const errors = [];
  const lines = [];
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_SHARE_EVERY_MS: "250" },
    timeout: 30000,
  });
  quiet(app.process().stderr).on("data", (d) => lines.push(...String(d).split("\n").filter((l) => l.trim())));
  const page = await app.firstWindow();
  page.on("console", (msg) => ["error", "warning"].includes(msg.type()) && errors.push(`[${msg.type()}] ${msg.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const up = () => cloud.db.tasks.some((t) => t.id === OWN && t.creator_id === ME);
  const theirsShown = () => page.locator('.kanban .task-row[data-title="Lee’s pricing page"]').count().then((n) => n > 0);
  try {
    // ---- a team that shares: the user's session goes up, and Lee's is on the board
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    const sharing = { up: await within(up), theirs: await within(theirsShown) };
    check(sharing.up && sharing.theirs && !analyticsOff(), "a team that shares: the session goes up, a teammate's is on the board, Analytics on", sharing);

    // ---- Settings › Team: Acme's owner has a switch, on; Design, the user only in it, shows Off where its switch would be
    await page.click('.sidebar-bottom button:has-text("Settings")');
    await page.locator(".settings-nav").getByRole("button", { name: "Team", exact: true }).click();
    const row = (team) => page.locator(`.team-settings[data-team="${team}"] .setting`, { has: page.getByText("Team sharing", { exact: true }) });
    const toggle = row(ACME).getByRole("switch", { name: "Team sharing" });
    await toggle.waitFor();
    const shown = { acme: await toggle.getAttribute("aria-checked"), design: await row(DESIGN).locator(".setting-readonly").textContent(), switches: await row(DESIGN).getByRole("switch").count() };
    check(shown.acme === "true" && shown.design === "Off" && shown.switches === 0, "Team sharing: its owner's switch, on; a member sees Off where it would be", shown);

    // ---- turned off, asked first: the switch off on the server, the session taken down, Lee's not shown, Analytics off
    await toggle.click();
    const off = page.getByRole("alertdialog", { name: "Turn off sharing for Acme?" });
    await off.getByRole("button", { name: "Turn off", exact: true }).click();
    const stopped = {
      server: await within(() => cloud.db.orgs.find((o) => o.id === ACME).sharing === false),
      down: await within(() => !up()),
      analytics: await within(analyticsOff),
      toggle: await within(async () => (await toggle.getAttribute("aria-checked")) === "false"),
    };
    await page.click(".page-back");
    stopped.hidden = await within(async () => !(await theirsShown()));
    check(Object.values(stopped).every(Boolean), "turned off, asked first: local only on the server, the session taken down, a teammate's not shown, Analytics off", stopped);
    await sleep(1000);
    check(!up(), "nothing of it goes up again while it's off", cloud.db.tasks.filter((t) => t.org_id === ACME).map((t) => t.title));

    // ---- turned on again, the Share dialog asking: the session goes up again; Analytics stays off (nobody's turned on)
    await page.click('.sidebar-bottom button:has-text("Settings")');
    await page.locator(".settings-nav").getByRole("button", { name: "Team", exact: true }).click();
    await toggle.click();
    await page.getByRole("alertdialog", { name: "Share your work with Acme?" }).getByRole("button", { name: "Share", exact: true }).click();
    const again = { server: await within(() => cloud.db.orgs.find((o) => o.id === ACME).sharing === true), up: await within(up), analyticsOff: analyticsOff() };
    check(again.server && again.up && again.analyticsOff, "turned on again (Share): the session goes up again, Analytics left off", again);

    // ---- a member inviting to a team that doesn't share: told only its owners can turn it on; nothing changes
    await page.locator(`.team-settings[data-team="${DESIGN}"]`).getByRole("button", { name: "Create link…", exact: true }).click();
    const told = page.getByRole("alertdialog", { name: "Team sharing is off in Design" });
    await told.waitFor();
    const words = await told.locator(".alert-description, p").first().textContent().catch(() => "");
    await told.getByRole("button", { name: "OK", exact: true }).click();
    const design = cloud.db.orgs.find((o) => o.id === DESIGN);
    check(/Only its owners can turn it on/.test(words ?? "") && design.sharing === false, "a member inviting to a team that doesn't share: told only its owners can turn it on, nothing changed", { words, sharing: design.sharing });

    check(errors.length === 0, "no errors in the console", errors);
  } catch (err) {
    failures++;
    console.log(`FAIL ${err.stack}`);
    console.log(lines.slice(-20).join("\n"));
  } finally {
    await app.close().catch(() => {});
    cloud.close();
  }
  console.log(failures ? `\n${failures} check(s) failed` : "\nall team sharing checks passed");
  process.exit(failures ? 1 : 0);
})();
