// A team project's skills in the app (docs/design.md, Skills): signed in to the project's team (the stand-in cloud), Project
// settings › Skills lists the team's (a teammate's too, by name), makes, names, describes and writes them, each saved to the
// team's server as it's left, and deletes them, asked first. A teammate's change meanwhile isn't overwritten: said so, and
// shown as it is now. Every agent of the project gets their list in its system prompt and reads one with read_skill; / in an
// input box offers them, and a message with one's name in it (/ui-review) brings its agent what it says.
// Signed out, the project's no team's: a line saying skills are the team's.
// Driven through the built app, hidden, --mock-ai, against the stand-in cloud (e2e/fakes/cloud.js).
// Usage: node e2e/skills.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { followProjectLink } = require("./lib/projectSettings");
const { TMP } = require("./lib/scratch");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const WORK = path.join(TMP, "skills");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const MAIN = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1600)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
async function until(fn, timeout = 8000) {
  const end = Date.now() + timeout;
  for (;;) {
    const got = await fn();
    if (got || Date.now() > end) return got;
    await sleep(80);
  }
}

// ---- the cloud: Acme, the user and Sam, its project demo, a skill of Sam's
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, SAM] = [1, 2].map(id);
const ACME = id(11);
const P_DEMO = id(21);
const OWN = id(100);
const stamp = new Date(Date.now() - 3_600_000).toISOString();
const SEED = {
  profiles: [{ id: ME, display_name: "Mat" }, { id: SAM, display_name: "Sam Rivera" }],
  orgs: [{ id: ACME, name: "Acme" }],
  org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, { org_id: ACME, user_id: SAM, role: "member" }],
  projects: [{ id: P_DEMO, org_id: ACME, repo: "github.com/acme/demo", name: "demo" }],
  skills: [{ id: id(41), org_id: ACME, project_id: P_DEMO, name: "release-notes", description: "Writing the release notes", content: "List each change in a line.", created_by: SAM, updated_by: SAM, version: 1, created_at: stamp, updated_at: stamp }],
};

// ---- scratch repo (on GitHub as acme/demo), data dir, the user's own chat in it
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, MAIN, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", "git@github.com:acme/demo.git"]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "team.json"), JSON.stringify({ current: ACME }));
const at = Date.now() - 600_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${OWN}.json`),
  JSON.stringify({
    id: OWN, projectId: "p-demo", worktreePath: MAIN, worktreeLabel: "main", title: "Write the notes", createdAt: at, updatedAt: at, readAt: at, visibility: "shared",
    messages: [{ id: "own-1", role: "user", text: "Write the notes", createdAt: at }, { id: "own-2", role: "assistant", text: "On it.", createdAt: at }],
  }),
);
const own = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${OWN}.json`), "utf8"));

(async () => {
  const cloud = await fakeCloud(SEED);
  cloud.signIn(DATA, ME);
  const errors = [];
  const launch = async (signedIn) => {
    const app = await electron.launch({
      executablePath: ELECTRON,
      args: [APP, "--hidden", "--mock-ai"],
      env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, ...(signedIn && { VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" }) },
      timeout: 30000,
    });
    const page = await app.firstWindow();
    page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
    await page.waitForSelector(".sidebar");
    return { app, page };
  };
  let { app, page } = await launch(true);
  const skillsIn = async () => {
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator(".kanban .kanban-scroll").waitFor();
    await page.locator(".kanban .kanban-scroll").click({ button: "right", position: { x: 6, y: 16 } });
    await page.getByRole("menuitem", { name: "Project settings" }).click();
    const settings = await followProjectLink(page, "demo");
    await settings.locator(".settings-nav-item", { hasText: /^Skills$/ }).click();
    return settings.locator('[data-section="skills"]');
  };
  /** Project settings, then Settings, closed: Escape until each's gone (an error popup open over them goes first). */
  const leave = async () => {
    for (const shown of [".page.project-settings", ".page.settings"]) {
      for (let i = 0; i < 4 && (await page.locator(shown).count()); i++) {
        await page.keyboard.press("Escape");
        await sleep(300);
      }
      await page.locator(shown).waitFor({ state: "detached" });
    }
  };
  const row = (name) => cloud.db.skills.find((s) => s.project_id === P_DEMO && s.name === name);
  try {
    // ---- the team's skills: Sam's, by name, when to use it after it
    const section = await skillsIn();
    const notes = section.locator('.skill[data-skill="release-notes"]');
    await notes.waitFor({ timeout: 10000 });
    check((await notes.locator(".skill-description").textContent()) === "Writing the release notes", "the team's skills listed (Sam's), each its name, when to use it after it");

    // ---- New skill: made on the team's server (new-skill), opened; named, described and written, each saved as it's left
    await section.getByRole("button", { name: "New skill" }).click();
    const made = section.locator('.skill[data-skill="new-skill"]');
    await made.waitFor();
    check(!!row("new-skill") && row("new-skill").created_by === ME && (await made.getAttribute("data-state")) === "open", "New skill: made on the team's server, by the user, opened", cloud.db.skills.map((s) => s.name));
    await made.getByLabel("Name").fill("UI review");
    await made.getByLabel("Name").press("Enter");
    const review = section.locator('.skill[data-skill="ui-review"]');
    await review.waitFor();
    await review.getByLabel("When to use it").fill("Reviewing a change to the app's UI");
    await review.getByLabel("When to use it").press("Enter");
    await review.getByLabel("What it says").fill("Look at every screen the change touches, light and dark.");
    await review.getByLabel("Name").focus();
    const saved = await until(() => row("ui-review")?.content.includes("light and dark") && row("ui-review"));
    check(
      !!saved && !row("new-skill") && saved.description === "Reviewing a change to the app's UI" && saved.content === "Look at every screen the change touches, light and dark." && saved.updated_by === ME,
      "named UI review, it's ui-review; described and written; each saved to the team's server as it's left",
      saved,
    );

    // ---- a teammate's change meanwhile: none saved over it, said so, shown as it is now
    Object.assign(row("ui-review"), { content: "Sam's way: every screen, both themes.", version: row("ui-review").version + 1, updated_by: SAM });
    await review.getByLabel("When to use it").fill("Mine");
    await review.getByLabel("When to use it").press("Enter");
    const said = await until(async () => (await page.locator('.error-popup[data-state="open"]').allTextContents()).join(" "));
    const shown = await until(async () => (await review.getByLabel("What it says").inputValue()) === "Sam's way: every screen, both themes." && (await review.getByLabel("What it says").inputValue()));
    check(
      /Couldn’t save the skill/.test(said) && /changed or deleted this skill meanwhile/.test(said) && row("ui-review").description === "Reviewing a change to the app's UI" && !!shown,
      "a teammate's change meanwhile: not overwritten, said so, and shown as it is now",
      { said, description: row("ui-review").description, shown },
    );

    // ---- Delete skill…: asked first, then gone from the team's server
    // Its trash, right there (no ⋯ of one: the user's call, Dec 20).
    await notes.getByRole("button", { name: "Delete skill…", exact: true }).click();
    const ask = page.getByRole("alertdialog");
    await ask.waitFor();
    check(!!row("release-notes"), "Delete skill… asks first: nothing gone yet");
    await ask.getByRole("button", { name: "Delete skill" }).click();
    await until(async () => !row("release-notes") && (await section.locator(".skill").count()) === 1);
    check(!row("release-notes") && same(await section.locator(".skill-name").allTextContents(), ["ui-review"]), "then gone from the team's server, the other kept", cloud.db.skills.map((s) => s.name));
    await leave();

    // ---- every agent of the project: their list in its system prompt; read_skill reads one
    await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
    await page.locator(".kanban").waitFor();
    await page.locator(`.kanban .task-row[data-title="Write the notes"]`).click();
    const box = ".thread:not([hidden]) .composer [role=textbox]";
    await page.locator(box).waitFor();
    const reply = async (words) => {
      const before = own().messages.length;
      await page.fill(box, words);
      await page.press(box, "Enter");
      return until(() => own().messages.length >= before + 2 && own().messages.at(-1).role === "assistant" && own().messages.at(-1), 20000);
    };
    const system = await reply("/system");
    const prompt = system?.parts?.filter((p) => p.type === "text").map((p) => p.text).join("") || system?.text || "";
    check(
      prompt.includes("read it with read_skill and follow it") && prompt.includes("<project_skills>\n- ui-review: Reviewing a change to the app's UI\n</project_skills>"),
      "its system prompt: the team's skills, each its name and when to use it, and to read one with read_skill",
      prompt.slice(Math.max(0, prompt.indexOf("skills") - 120), prompt.indexOf("</project_skills>") + 20),
    );
    const called = await reply(`/tool read_skill ${JSON.stringify({ name: "ui-review" })}`);
    const output = called?.parts?.find((p) => p.type === "tool-read_skill")?.output;
    check(output?.name === "ui-review" && output.content === "Sam's way: every screen, both themes." && output.changedBy === "Sam Rivera", "read_skill: what the skill says, who changed it last", output);

    // ---- called by name: / offers them by what's typed of their names, ↩ puts one in the box; sent, its agent gets what it says
    await page.locator(box).pressSequentially("/re");
    const menu = page.getByRole("listbox", { name: "Skills" });
    await menu.waitFor();
    const offered = await menu.getByRole("option").allTextContents();
    await page.press(box, "Enter");
    const filled = await page.locator(`${box} .skill-chip`).textContent();
    check(same(offered, ["/ui-reviewReviewing a change to the app's UI"]) && filled === "ui-review" && (await menu.count()) === 0, "/ in a chat's box offers the team's skills; ↩ puts the one lit in the box, one thing among its words", { offered, filled });
    const words = () => page.locator(box).evaluate((el) => [el.textContent, el.querySelectorAll(".skill-chip").length]);
    await page.press(box, "Backspace");
    await menu.waitFor();
    const text = await words();
    await page.press(box, "Meta+z");
    const again = await words();
    check(same(text, ["/ui-review", 0]) && same(again, ["ui-review ", 1]), "⌫ turns it back to text, its menu open again; ⌘Z, a thing again", { text, again });
    await page.press(box, "Home");
    await page.locator(box).pressSequentially("so");
    const beside = await words();
    check(same(beside, ["so ui-review ", 1]), "typed right before it, it's still a thing, a space between them", beside);
    await page.fill(box, "");
    await page.locator(box).pressSequentially("Check it with /re");
    await menu.waitFor();
    await page.press(box, "Enter");
    const among = await words();
    check(same(among, ["Check it with ui-review ", 1]), "and so in the middle of a message", among);
    const answered = JSON.stringify(await reply("Check the login page with /ui-review and say"));
    check(own().messages.at(-2).text === "Check the login page with /ui-review and say" && answered.includes("Sam's way: every screen, both themes."), "sent: kept as typed, its agent told what the skill says", answered.slice(0, 600));

    // ---- signed out: the project's no team's, its skills this computer's (main/sharing.ts): none yet, New skill there
    await app.close();
    ({ app, page } = await launch(false));
    const out = await skillsIn().catch(() => null);
    const line = out && (await out.locator(".empty").textContent().catch(() => null));
    check(line === "No skills" && (await out.getByRole("button", { name: "New skill" }).count()) === 1, "signed out: the project's own skills, on this computer: none yet, New skill", line);
    check(errors.length === 0, "no page errors", errors);
  } finally {
    await app.close();
    cloud.close();
  }
  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  process.exit(failures === 0 ? 0 : 1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
