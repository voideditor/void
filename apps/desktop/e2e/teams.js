// Teams, signed in to a stand-in for the cloud (e2e/fakes/cloud.js): the team switcher's menu and Projects' tooltip at their
// rows' right ends; Invite people… (the team shown's settings, its invite link copied on a click, nothing picked out,
// New team a link to Settings › Team, its New team lit in the middle of the page); Settings › Team, every team the
// account's in (one it owns and one it was invited to), what only owners can do there for that team's owners alone, all of
// it there as it opens; no project's own settings in Settings.
// Usage: node e2e/teams.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "teams");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const REPO = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const near = (a, b) => Math.abs(a - b) <= 1;

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1);
const LEE = id(2);
const ACME = id(100);
const SIDE = id(101);
// Acme's, enough members that its New team is under the page's end as Team's shown.
const PEOPLE = ["Sam Rivera", "Priya Shah", "Ana Lopez", "Bo Chen", "Cy Diaz", "Dee Fox", "Eli Gray"].map((name, i) => ({ id: id(10 + i), display_name: name }));
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, { id: LEE, display_name: "Lee Park", github_login: "leep" }, ...PEOPLE],
  orgs: [
    { id: ACME, name: "Acme" },
    { id: SIDE, name: "Side project" },
  ],
  org_members: [
    { org_id: ACME, user_id: ME, role: "owner" },
    ...PEOPLE.map((p) => ({ org_id: ACME, user_id: p.id, role: "member" })),
    { org_id: SIDE, user_id: LEE, role: "owner" },
    { org_id: SIDE, user_id: ME, role: "member" },
  ],
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, REPO, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"]]) execFileSync("git", args, { cwd: REPO, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "team.json"), JSON.stringify({ current: ACME }));

/** In the page: an element's box, rounded to half pixels. */
function boxes(selectors) {
  const of = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, r: r.right, b: r.bottom, w: r.width, h: r.height };
  };
  return Object.fromEntries(Object.entries(selectors).map(([name, selector]) => [name, of(document.querySelector(selector))]));
}

/** In the page: what `selector`'s box is each frame (from its first) for `ms`, as "x y w h". */
function framesOf([selector, ms]) {
  return new Promise((resolve) => {
    const seen = [];
    const end = performance.now() + ms;
    const tick = () => {
      const el = document.querySelector(selector);
      if (el) {
        const r = el.getBoundingClientRect();
        seen.push([r.x, r.y, r.width, r.height].map(Math.round).join(" "));
      }
      if (performance.now() < end) requestAnimationFrame(tick);
      else resolve(seen);
    };
    requestAnimationFrame(tick);
  });
}

/** What a link into Settings points at (`selector`): lit (data-linked, its animation running), and in the page's view. */
const litIn = (page, selector) =>
  page.evaluate((selector) => {
    const el = document.querySelector(selector);
    const view = document.querySelector(".settings-page");
    if (!el || !view) return null;
    const box = el.getBoundingClientRect();
    const page = view.getBoundingClientRect();
    return { lit: el.hasAttribute("data-linked") && getComputedStyle(el).animationName === "linked", inView: box.top >= page.top && box.bottom <= page.bottom, text: (el.textContent || el.getAttribute("placeholder") || "").trim() };
  }, selector);

(async () => {
  const cloud = await fakeCloud(SEED);
  cloud.signIn(DATA, ME);
  const errors = [];
  const app = await electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" },
    timeout: 30000,
  });
  app.process().stderr.on("data", (d) => /error|exception/i.test(String(d)) && !/Debugger|task_policy_set/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (msg) => ["error", "warning"].includes(msg.type()) && errors.push(`[${msg.type()}] ${msg.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 600));
  await page.waitForSelector(".team-switcher", { timeout: 20000 });
  // Every team's members read once the teams are known: by now, as the user would open them.
  await sleep(1500);

  // ---- the team switcher's menu: under its row, its left edge at the row's (the switcher's at the sidebar's left)
  await page.locator(".team-switcher").click();
  await page.locator(".team-menu").waitFor();
  await sleep(200);
  let at = await page.evaluate(boxes, { row: ".team-switcher", menu: ".team-menu" });
  check(near(at.menu.x, at.row.x) && at.menu.y >= at.row.b, "the team switcher's menu: under its row, its left edge at the row's", at);
  const teams = await page.locator(".team-menu .menu-item .label").allTextContents();
  check(same(teams.slice(0, 2), ["Acme", "Side project"]), "its teams: the one it owns and the one it's in", teams);

  // ---- Invite people…: the team shown's settings; its link copied on a click, nothing picked out
  await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
  const dialog = page.locator(".alert.invite");
  await dialog.waitFor();
  const opened = await page.evaluate(framesOf, [".alert.invite", 400]);
  check(opened.length > 4 && opened.every((f) => f === opened[0]), "Invite people… opens whole: as tall from its first frame (its members read already)", opened);
  const field = dialog.locator(".copy-field input");
  await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field input")?.value.includes("/join/invite-"));
  check((await dialog.locator(".share-new").count()) === 0 && (await dialog.locator(".setting-label", { hasText: "Name" }).count()) === 1, "it's the team shown's settings alone: no New team row in it");
  const picked = () => field.evaluate((el) => ({ start: el.selectionStart, end: el.selectionEnd, length: el.value.length }));
  await field.click();
  const onClick = await picked();
  await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field .icon-button")?.getAttribute("aria-label") === "Copied", null, { timeout: 3000 }).catch(() => {});
  const said = await dialog.locator(".copy-field .icon-button").getAttribute("aria-label");
  check(onClick.start === onClick.end && onClick.length > 0 && said === "Copied", "its invite link, clicked: copied (Copy says so), nothing picked out", { ...onClick, said });

  // ---- New team: a link at the buttons' left, on Done's line; it shows Settings › Team, its button in the middle, lit
  at = await page.evaluate(boxes, { dialog: ".alert.invite", link: ".alert.invite .alert-aside", done: ".alert.invite .alert-buttons .button.primary", title: ".alert.invite .alert-title" });
  const linkText = await dialog.locator(".alert-aside").textContent();
  check(
    linkText === "New team" && near(at.link.x, at.title.x) && Math.abs(at.link.y + at.link.h / 2 - (at.done.y + at.done.h / 2)) <= 1,
    "New team: a link at the buttons' left, as far left as the title, on Done's line",
    { linkText, ...at },
  );
  await dialog.locator(".alert-aside").click();
  const settings = page.locator(".page.settings");
  await settings.waitFor();
  await dialog.waitFor({ state: "detached" });
  await sleep(400);
  const shown = await page.evaluate(() => {
    const view = document.querySelector(".settings-page");
    const fade = parseFloat(getComputedStyle(view).scrollPaddingTop) || 0;
    const button = document.querySelector('.settings-section[data-section="share"] .share-new .button').getBoundingClientRect();
    const page = view.getBoundingClientRect();
    return { chosen: document.querySelector(".settings-nav-item[aria-current]")?.textContent, top: button.top, bottom: button.bottom, pageTop: page.top + fade, pageBottom: page.bottom - fade, scrolled: view.scrollTop };
  });
  const newTeamLit = await litIn(page, '.settings-section[data-section="share"] .share-new .button');
  check(!!newTeamLit?.lit && newTeamLit.text === "New team", "what it links to lit (Lit): Team's New team", newTeamLit);
  const middle = Math.abs((shown.top + shown.bottom) / 2 - (shown.pageTop + shown.pageBottom) / 2) <= 2;
  check(shown.chosen === "Team" && middle && shown.scrolled > 0, "it opens Settings on Team, its New team in the middle of the page", shown);

  // ---- Settings › Team: every team the account's in, as the switcher lists them; owners' controls on the one it owns alone
  const team = (teamId) => page.locator(`.team-settings[data-team="${teamId}"]`);
  const listed = await page.locator(".team-settings").evaluateAll((els) => els.map((el) => el.dataset.team));
  check(same(listed, [ACME, SIDE]), "Settings › Team lists every team the account's in, as the switcher does", listed);
  const owned = {
    name: await team(ACME).locator("input").first().inputValue().catch(() => null),
    newLink: await team(ACME).getByRole("button", { name: "Reset link" }).count(),
    removes: await team(ACME).getByRole("button", { name: "Remove" }).count(),
    leave: await team(ACME).getByRole("button", { name: "Leave" }).count(),
  };
  check(same(owned, { name: "Acme", newLink: 1, removes: PEOPLE.length, leave: 0 }), "the one it owns: its name to type over, Reset link, Remove by each other member", owned);
  const joined = {
    name: await team(SIDE).locator(".setting-value").first().textContent(),
    inputs: await team(SIDE).locator("input:not([readonly])").count(),
    newLink: await team(SIDE).getByRole("button", { name: "Reset link" }).count(),
    removes: await team(SIDE).getByRole("button", { name: "Remove" }).count(),
    leave: await team(SIDE).getByRole("button", { name: "Leave" }).count(),
    members: await team(SIDE).locator(".share-name").allTextContents(),
    link: await team(SIDE).locator(".copy-field input").inputValue(),
  };
  check(
    same(joined, { name: "Side project", inputs: 0, newLink: 0, removes: 0, leave: 1, members: ["Lee Park", "Andrew"], link: `https://void-dispatch.com/join/invite-${SIDE.slice(-4)}` }),
    "the one it was invited to: its name and Leave, its link to copy; no renaming, no Reset link, no Remove",
    joined,
  );
  const create = await page.locator('.settings-section[data-section="share"] .share-new .button').textContent();
  const lastTeam = await page.evaluate(() => {
    const section = document.querySelector('.settings-section[data-section="share"]');
    return [...section.querySelectorAll(":scope > .team-settings, :scope > .share-new")].map((el) => el.className);
  });
  check(create === "New team" && lastTeam.at(-1).includes("share-new"), "last, after the teams: New team", { create, lastTeam });
  // No project's own settings here: those are its Settings…'s.
  const sections = await page.locator(".settings-nav-item .label").allTextContents();
  check(!sections.includes("demo") && sections.at(-1) === "New projects", "Settings has no project's own section", sections);

  // ---- Settings opens whole: Team as tall from its first frame (every team's members read already)
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  const frames = await page.evaluate(framesOf, ['.settings-section[data-section="share"]', 500]);
  check(frames.length > 4 && frames.every((f) => f.split(" ").slice(2).join(" ") === frames[0].split(" ").slice(2).join(" ")), "Settings opens whole: Team as tall from its first frame", frames);
  await page.keyboard.press("Escape");
  await settings.waitFor({ state: "detached" });

  // ---- Projects has no tooltip: it says what it does (clicked, All projects)
  await page.locator(".sidebar-head-label").hover();
  await sleep(900);
  check((await page.locator(".tooltip").count()) === 0, "Projects, pointed at: no tooltip (it says what it does)", await page.locator(".tooltip").allInnerTexts());
  await page.mouse.move(700, 400);

  // ---- Delete: by the name of a team it owns, while the account has another; asked first, then gone for everyone, another
  // team shown. The account's only team (Side project, its owner's by then too) has none.
  await page.locator(".sidebar-bottom .row-main", { hasText: "Settings" }).click();
  await settings.waitFor();
  const deletes = { owned: await team(ACME).getByRole("button", { name: "Delete" }).count(), joined: await team(SIDE).getByRole("button", { name: "Delete" }).count() };
  check(same(deletes, { owned: 1, joined: 0 }), "Delete: by the name of the team it owns (it has another to be in), not by the one it was invited to's", deletes);
  cloud.db.org_members.find((m) => m.org_id === SIDE && m.user_id === ME).role = "owner";
  await team(ACME).getByRole("button", { name: "Delete" }).click();
  const ask = page.locator(".alert");
  await ask.waitFor();
  const asked = [await ask.locator(".alert-title").textContent(), await ask.locator(".alert-description").textContent()];
  // As GitHub has it: Delete's off till the team's name is typed, exactly.
  const typing = ask.getByRole("textbox");
  const offAtFirst = await ask.getByRole("button", { name: "Delete" }).isDisabled();
  await typing.fill("Acm");
  const offPartway = await ask.getByRole("button", { name: "Delete" }).isDisabled();
  await typing.fill("Acme");
  const onTyped = await ask.getByRole("button", { name: "Delete" }).isEnabled();
  check(offAtFirst && offPartway && onTyped, "Delete Acme?: its Delete off till Acme's typed, exactly", { offAtFirst, offPartway, onTyped });
  await ask.getByRole("button", { name: "Delete" }).click();
  await page.waitForFunction((side) => [...document.querySelectorAll(".team-settings")].map((el) => el.dataset.team).join() === side, SIDE, { timeout: 15000 }).catch(() => null);
  const after = {
    asked,
    gone: !cloud.db.orgs.some((o) => o.id === ACME),
    listed: await page.locator(".team-settings").evaluateAll((els) => els.map((el) => el.dataset.team)),
    shown: await page.locator(".team-switcher .label").textContent(),
    renamable: await team(SIDE).locator("input:not([readonly])").count(),
    deletes: await team(SIDE).getByRole("button", { name: "Delete" }).count(),
  };
  check(
    same(after, { asked: ["Delete Acme?", "Deletes everything in it, for everyone. Can’t be undone."], gone: true, listed: [SIDE], shown: "Side project", renamable: 1, deletes: 0 }),
    "asked first; then gone for everyone, the other team shown; the account's only team, though it owns it, has no Delete",
    after,
  );

  check(errors.length === 0, "no errors in the console", errors);
  await app.close();
  cloud.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
