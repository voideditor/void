// Local till it's shared (main/sharing.ts; docs/design.md, Sharing; the user's calls, Dec 20: "everything (memories, skills,
// chats) should be local until the user joins/creates a team"; then "User should not have to create a team they should still
// start out with a team eg Mathews Team however when they want to share with others or accept invite it should make them
// click that modal thing that allows us to securely store their data (sessions, memories, skill files) across team, private
// and never trained on"). A new account's own team is shown (its switcher, Settings › Team), but nothing goes up to it (no
// session, project, memory or skill) and it has no invite link; a skill made in Project settings is kept on this computer
// (its Skills say so). Inviting someone asks first (how its data's kept): Cancel leaves it as it is; Share shows its link
// (lit, from Add a member) and the session, its project, the memory made here from it and the skill go up, gone from here. A
// team joined elsewhere is asked about too: Not now leaves it shown, not shared with (Create link… there asks again).
// As a server without its owners' switch says it (`teamSharing: false`: no column, each computer saying yes for itself, as
// before supabase/migrations' team_sharing); with the switch, e2e/team-sharing.js.
// Drives the built app, hidden, with --mock-ai, against the stand-in cloud (e2e/fakes/cloud.js).
// Usage: node e2e/local-first.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "local-first");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");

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

// ---- the cloud: the account and the team made with it at sign-up (the same moment), nobody else in it, nothing on it
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, LEE, STARTER, DESIGN] = [1, 2, 11, 12].map(id);
const OWN = id(100);
const BORN = new Date(Date.now() - 86_400_000).toISOString();
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com", created_at: BORN }, { id: LEE, display_name: "Lee Park" }],
  orgs: [{ id: STARTER, name: "Andrew’s team", created_by: ME, created_at: BORN }],
  org_members: [{ org_id: STARTER, user_id: ME, role: "owner" }],
};

// ---- a repository on GitHub (acme/demo) with a session in it, made with no team, and a memory made from it here
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, MAIN, path.join(DATA, "threads"), path.join(DATA, "local")]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", "git@github.com:acme/demo.git"], ["worktree", "add", "-q", "-b", "work", REPO]]) {
  execFileSync("git", args, { cwd: MAIN, env });
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
const at = Date.now() - 600_000;
const ownFile = path.join(DATA, "threads", `${OWN}.json`);
fs.writeFileSync(ownFile, JSON.stringify({
  id: OWN, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Make a dark mode toggle", createdAt: at, updatedAt: at, readAt: at, visibility: "shared",
  messages: [{ id: "own-1", role: "user", text: "Make a dark mode toggle", createdAt: at }, { id: "own-2", role: "assistant", text: "Done.", createdAt: at }],
}));
const memoriesFile = path.join(DATA, "local", "memories.json");
const skillsFile = path.join(DATA, "local", "skills.json");
// An older memory from automatic extraction still moves with its session, as an agent-written memory on the server.
fs.writeFileSync(memoriesFile, JSON.stringify({ "p-demo": [{ id: "local-memory-1", name: "Theme", content: "The theme follows the system.", origin: "automatic", sourceTaskId: OWN, version: 1, createdAt: at, updatedAt: at }] }));
const readJson = (file) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {});

(async () => {
  const cloud = await fakeCloud(SEED, { teamSharing: false });
  // A new account: no team said yes to on this computer (sharing.json).
  cloud.signIn(DATA, ME, { sharing: false });
  const errors = [];
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_SHARE_EVERY_MS: "250" },
    timeout: 30000,
  });
  const page = await app.firstWindow();
  page.on("console", (msg) => msg.type() === "error" && errors.push(msg.text()));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await page.waitForSelector(".sidebar");
  const uploads = () => cloud.requests.filter((r) => /^(POST|PATCH|DELETE) (tasks|task_chats|messages|projects|memories|skills|rpc\/invite_link)\b/.test(r));
  const showTeam = async () => {
    await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
    await page.locator(".page.settings .settings-nav-item", { hasText: /^Team$/ }).click();
    await page.mouse.move(0, 0);
  };
  const closeSettings = async () => {
    await page.keyboard.press("Escape");
    await page.locator(".page.settings").waitFor({ state: "hidden" });
  };
  const teamCard = (id) => page.locator(`.page.settings .team-settings[data-team="${id}"]`);
  const ask = (name) => page.getByRole("alertdialog", { name: `Share your work with ${name}?` });

  // ---- its own team, shown; nothing up to it, no invite link
  await page.locator(".team-switcher .label").filter({ hasText: "Andrew’s team" }).waitFor({ timeout: 15000 });
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  await page.locator('.kanban .task-row[data-title="Make a dark mode toggle"]').waitFor({ timeout: 10000 });
  // A few rounds of sharing (a quarter second each), for anything that would go up to.
  await sleep(2000);
  await showTeam();
  const own = teamCard(STARTER);
  await own.waitFor({ timeout: 5000 });
  const alone = {
    uploads: uploads(), team: JSON.parse(fs.readFileSync(ownFile, "utf8")).teamId ?? null,
    link: await own.locator(".copy-field").count(), create: await own.getByRole("button", { name: "Create link…" }).count(),
  };
  check(alone.uploads.length === 0 && alone.team === STARTER && alone.link === 0 && alone.create === 1,
    "its own team shown: the session its, nothing uploaded, no invite link (Create link… instead)", alone);

  // ---- a skill made before anyone's invited: kept on this computer, said so
  await own.getByRole("button", { name: "Open demo settings", exact: true }).click();
  const project = page.locator(".page.project-settings");
  await project.waitFor({ timeout: 5000 });
  await project.locator(".settings-nav-item", { hasText: /^Skills$/ }).click();
  const heading = await project.locator('[data-section="skills"] .settings-heading [aria-label="Only you"]').count();
  await project.getByRole("button", { name: "New skill", exact: true }).click();
  const kept = await within(() => readJson(skillsFile)["p-demo"]?.some((s) => s.name === "new-skill"), 5000);
  check(heading === 1 && kept && uploads().length === 0, "Project settings › Skills: Only you; New skill kept on this computer, nothing uploaded", { heading, kept, uploads: uploads() });
  await page.keyboard.press("Escape");
  await project.waitFor({ state: "hidden" });

  // ---- inviting asks first: Cancel, nothing; Add a member, then Share: its link, lit, and everything up, gone from here
  await own.getByRole("button", { name: "Create link…" }).click();
  const question = ask("Andrew’s team");
  await question.waitFor({ timeout: 5000 });
  const said = await question.locator(".alert-description").textContent();
  const buttons = await question.locator(".alert-buttons button").allTextContents();
  // Preview shared files: one folder of the team's, made from this computer's files (not opened here: that's Finder's).
  const link = await question.locator(".alert-description").getByRole("button", { name: "Preview shared files", exact: true }).count();
  const folder = await page.evaluate((team) => window.api.sharedFiles(team), STARTER);
  const listed = (dir, at = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listed(path.join(dir, e.name), `${at}${e.name}/`) : [`${at}${e.name}`]));
  const files = listed(folder).sort();
  const session = fs.readFileSync(path.join(folder, "Sessions", "Make a dark mode toggle.md"), "utf8");
  await question.getByRole("button", { name: "Cancel" }).click();
  await question.waitFor({ state: "detached" });
  check(said === "Void will securely store your sessions, memories and skills so everyone in Andrew’s team can see them. Other teams and workspaces are not affected. Preview shared files" &&
    link === 1 && buttons.join(" ") === "Cancel Share" && uploads().length === 0 && (await own.locator(".copy-field").count()) === 0,
    "Create link…: asked first, in the user's words with Preview shared files (Cancel or Share); Cancel, nothing made or uploaded", { said, link, buttons });
  check(JSON.stringify(files) === JSON.stringify(["Memories/demo · Theme.md", "README.md", "Sessions/Make a dark mode toggle.md", "Skills/demo · new-skill.md"]) &&
    session.includes("You: Make a dark mode toggle") && session.includes("Agent: Done.") && uploads().length === 0,
    "Preview shared files: the team's folder, its session as Share sends it, the memory from it and the project's skill; nothing uploaded", { files, session });
  await own.getByRole("button", { name: "Add a member" }).click();
  await ask("Andrew’s team").getByRole("button", { name: "Share", exact: true }).click();
  // Shared with once said yes to, its invite link focused, its outline saying so (docs/design.md, Lit: no ring).
  const focusedLink = () => own.evaluate((el) => !!el.querySelector(".copy-field > .input") && document.activeElement === el.querySelector(".copy-field > .input"));
  await within(focusedLink);
  const lit = (await focusedLink()) ? 1 : 0;
  const up = await within(() =>
    cloud.db.tasks.some((t) => t.id === OWN && t.org_id === STARTER) &&
    cloud.db.projects.some((p) => p.org_id === STARTER && p.repo === "github.com/acme/demo") &&
    cloud.db.memories.some((m) => m.org_id === STARTER && m.name === "Theme" && m.created_by === ME && m.origin === "manual" && m.source_task_id === null) &&
    cloud.db.skills.some((s) => s.org_id === STARTER && s.name === "new-skill") &&
    !readJson(memoriesFile)["p-demo"]?.length && !readJson(skillsFile)["p-demo"]?.length);
  const moved = { lit, up, memories: readJson(memoriesFile)["p-demo"] ?? [], skills: readJson(skillsFile)["p-demo"] ?? [] };
  check(lit === 1 && up && moved.memories.length === 0 && moved.skills.length === 0,
    "Add a member, Share: its invite link focused; the session, its project, its memory and the skill up on the team, gone from here", moved);

  // ---- a team joined elsewhere: asked; Not now leaves it shown, not shared with; Create link… there asks again
  await closeSettings();
  cloud.db.orgs.push({ id: DESIGN, name: "Design", created_by: LEE });
  cloud.db.org_members.push({ org_id: DESIGN, user_id: LEE, role: "owner" }, { org_id: DESIGN, user_id: ME, role: "member" });
  await app.evaluate(({ app }) => void app.emit("browser-window-focus"));
  const joined = ask("Design");
  await joined.waitFor({ timeout: 10000 });
  const offered = await joined.locator(".alert-buttons button").allTextContents();
  await joined.getByRole("button", { name: "Not now", exact: true }).click();
  await joined.waitFor({ state: "detached" });
  await showTeam();
  const design = teamCard(DESIGN);
  await design.waitFor({ timeout: 5000 });
  const later = {
    offered, shown: await page.locator(".team-switcher .label").textContent(), link: await design.locator(".copy-field").count(),
    create: await design.getByRole("button", { name: "Create link…" }).count(), up: cloud.db.tasks.filter((t) => t.org_id === DESIGN).length,
  };
  check(later.offered.join(" ") === "Not now Share" && later.shown === "Andrew’s team" && later.link === 0 && later.create === 1 && later.up === 0,
    "a team joined elsewhere: asked; Not now leaves it listed, not shared with (Create link…), nothing uploaded to it", later);
  await design.getByRole("button", { name: "Create link…" }).click();
  await ask("Design").getByRole("button", { name: "Share", exact: true }).click();
  await design.locator(".copy-field").waitFor({ timeout: 10000 }).catch(() => {});
  check((await design.locator(".copy-field").count()) === 1, "Create link…, Share: shared with, its link there");

  check(errors.length === 0, "no errors in the console", errors);
  await app.close();
  cloud.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
