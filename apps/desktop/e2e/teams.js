// Teams, signed in to a stand-in for the cloud (e2e/fakes/cloud.js): the team switcher's menu and Projects' tooltip at their
// rows' right ends; Invite people… (the team shown's settings, its invite link copied on a click, nothing picked out,
// no name editor or Add a member, New team a link to Settings › Team, its New
// team's field open, focused, in the middle of the page); Settings › Team, every team the account's in (one it owns and one
// it was invited to), what only owners can do there for that team's owners alone, all of it there as it opens: a name typed
// over in place, Escape putting it back, Enter or a click away saving it (shown at once); Add a member, its card's whole row,
// focusing its team's invite link, brought to the page's middle if it's out of sight; New team's field and Create team, nothing made
// with nothing typed, a name typed making it; each team's projects listed under that team. Usage data (to a stand-in for
// PostHog): a team joined, made or shared with and a link copied, once each, with no team's name or ID.
// Usage: node e2e/teams.js
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const { settingsAction } = require("./lib/settingsMenu");
const { fakeCloud } = require("./fakes/cloud");
const { fakePostHog } = require("./fakes/posthog");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const { quiet } = require("./lib/quiet");
const WORK = path.join(TMP, "teams");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");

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
  projects: [{ id: id(200), org_id: SIDE, repo: "github.com/lee/tool", name: "tool", removed_at: null }],
  org_members: [
    { org_id: ACME, user_id: ME, role: "owner" },
    ...PEOPLE.map((p) => ({ org_id: ACME, user_id: p.id, role: "member" })),
    { org_id: SIDE, user_id: LEE, role: "owner" },
    { org_id: SIDE, user_id: ME, role: "member" },
  ],
};

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, BIN, path.join(DATA, "threads")]) fs.mkdirSync(dir, { recursive: true });
// A team can be joined without a local checkout.
fs.writeFileSync(path.join(BIN, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo" }, { id: "no-project", name: "No project" }]));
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

/**
 * In the page: what `selector`'s box is each frame (from its first) for `ms`, as "x y w h"; on past it while a busy computer has
 * drawn fewer than 6 frames (5 s at most), so a check of what it does frame to frame has frames to go by.
 */
function framesOf([selector, ms]) {
  return new Promise((resolve) => {
    const seen = [];
    const start = performance.now();
    const tick = () => {
      const el = document.querySelector(selector);
      if (el) {
        const r = el.getBoundingClientRect();
        seen.push([r.x, r.y, r.width, r.height].map(Math.round).join(" "));
      }
      const since = performance.now() - start;
      if (since < ms || (seen.length < 6 && since < 5000)) requestAnimationFrame(tick);
      else resolve(seen);
    };
    requestAnimationFrame(tick);
  });
}

/** In the page: what `selector` says each frame (a field's value, else its words), from its first, for `ms`. */
function saysOf([selector, ms]) {
  return new Promise((resolve) => {
    const seen = [];
    const end = performance.now() + ms;
    const tick = () => {
      const el = document.querySelector(selector);
      seen.push(el ? (el.matches("input") ? el.value : el.textContent) : null);
      if (performance.now() < end) requestAnimationFrame(tick);
      else resolve(seen);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * In the page: Settings' `selector` (a team's invite link) as Add a member shows it: focused, its outline --accent (as every
 * field's is while it has the focus), how many things are lit (none: docs/design.md, Lit), whether it's all in sight (clear of
 * the page's fades), how far its middle is from the page's, and how far the page's scrolled.
 */
function shownLink(selector) {
  const el = document.querySelector(selector);
  const view = document.querySelector(".settings-page");
  if (!el || !view) return null;
  const fade = parseFloat(getComputedStyle(view).scrollPaddingTop) || 0;
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  const probe = document.body.appendChild(document.createElement("i"));
  probe.style.color = "var(--accent)";
  const accent = getComputedStyle(probe).color;
  probe.remove();
  return {
    focused: document.activeElement === el && getComputedStyle(el).borderTopColor === accent,
    litCount: document.querySelectorAll("[data-linked]").length,
    inSight: box.top >= port.top + fade && box.bottom <= port.bottom - fade,
    off: Math.round(box.top + box.height / 2 - (port.top + port.height / 2)),
    scrolled: Math.round(view.scrollTop),
    max: view.scrollHeight - view.clientHeight,
  };
}

/** Its middle at the page's middle (to a pixel or two), or the page as far as it scrolls that way. */
const centered = (at) => Math.abs(at.off) <= 2 || (at.off < 0 && at.scrolled <= 1) || (at.off > 0 && at.scrolled >= at.max - 1);


/** --muted as the page has it, rgb(…): an icon's color. */
const mutedNow = (page) => page.evaluate(() => {
  const probe = document.createElement("div");
  probe.style.color = "var(--muted)";
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
});

(async () => {
  const cloud = await fakeCloud(SEED);
  cloud.signIn(DATA, ME);
  const posthog = fakePostHog();
  await new Promise((r) => posthog.server.listen(0, "127.0.0.1", r));
  const errors = [];
  const launch = () => electron.launch({
    executablePath: ELECTRON,
    args: [APP, "--hidden", "--mock-ai"],
    env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key", VOID_ANALYTICS: "1", VOID_ANALYTICS_HOST: `http://127.0.0.1:${posthog.server.address().port}` },
    timeout: 30000,
  });
  const app = await launch();
  quiet(app.process().stderr).on("data", (d) => /error|exception/i.test(String(d)) && !/Debugger|task_policy_set/.test(String(d)) && errors.push(`[main] ${d}`));
  const page = await app.firstWindow();
  page.on("console", (msg) => ["error", "warning"].includes(msg.type()) && errors.push(`[${msg.type()}] ${msg.text()}`));
  page.on("pageerror", (e) => errors.push(`[exception] ${e.message}`));
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1200, 600));
  await page.waitForSelector(".team-switcher", { timeout: 20000 });
  // Every team's members read once the teams are known: by now, as the user would open them.
  await sleep(1500);

  // ---- the team switcher's menu: under its row, its left edge at the row's, its arrow after its name (Andrew's call, Dec 28)
  await page.locator(".team-switcher").click();
  await page.locator(".team-menu").waitFor();
  await sleep(200);
  let at = await page.evaluate(boxes, { row: ".team-switcher", menu: ".team-menu" });
  check(near(at.menu.x, at.row.x) && at.menu.y >= at.row.b, "the team switcher's menu: under its row, its left edge at the row's", at);
  const arrowAfter = await page.locator(".team-switcher").evaluate((el) => el.querySelector(".team-switcher-chevron").getBoundingClientRect().left - el.querySelector(".label").getBoundingClientRect().right);
  check(arrowAfter >= 0 && arrowAfter <= 8, "its arrow right after the team's name", arrowAfter);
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
  check((await dialog.locator(".alert-title").textContent()) === "Invite people to Acme" &&
    !(await dialog.locator(".share-new, .share-add, .setting-rename").count()) &&
    !(await dialog.locator(".setting-name", { hasText: /^Name$/ }).count()), "The invite dialog names the team in its title and omits team management rows");
  const ring = (el) => el.matches(":focus") && getComputedStyle(el).outlineStyle === "solid";
  const done = dialog.getByRole("button", { name: "Done" });
  check(await done.evaluate(ring), "Invite people opened by mouse shows the keyboard ring on Done before Tab");
  const picked = () => field.evaluate((el) => ({ start: el.selectionStart, end: el.selectionEnd, length: el.value.length }));
  await field.click();
  const onClick = await picked();
  check(await done.evaluate((el) => getComputedStyle(el).outlineStyle === "none"), "clicking the link clears the ring");
  await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field .icon-button")?.getAttribute("aria-label") === "Copied", null, { timeout: 3000 }).catch(() => {});
  const said = await dialog.locator(".copy-field .icon-button").getAttribute("aria-label");
  check(onClick.start === onClick.end && onClick.length > 0 && said === "Copied", "its invite link, clicked: copied (Copy says so), nothing picked out", { ...onClick, said });
  const copiedColor = { check: await dialog.locator(".copy-field .icon-button").evaluate((el) => getComputedStyle(el).color), muted: await mutedNow(page) };
  check(copiedColor.check === copiedColor.muted, "its Copied check in --muted, its icon's own color (not green)", copiedColor);
  // The hand over all of it, edge to edge, Copy too, and a click anywhere on it copies (Mathew's call, Jan 1: "this whole
  // field should get cursor pointer").
  const notHand = await dialog.locator(".copy-field").evaluate((field) => {
    const box = field.getBoundingClientRect();
    const off = [];
    for (let y = Math.ceil(box.top) + 0.5; y < box.bottom; y += 2) {
      for (let x = Math.ceil(box.left) + 0.5; x < box.right; x += 2) {
        const el = document.elementFromPoint(x, y);
        if (!el || !field.contains(el) || getComputedStyle(el).cursor !== "pointer") off.push([Math.round(x - box.left), Math.round(y - box.top), el?.className]);
      }
    }
    return off.slice(0, 5);
  });
  check(notHand.length === 0, "the hand all over its invite link's field, its edges and Copy too", notHand);
  await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field .icon-button")?.getAttribute("aria-label") !== "Copied", null, { timeout: 5000 }).catch(() => {});
  // Copy in the field's middle: 2 in from its top, bottom and end, square (never hung past its edge, as a small icon button's 24 was).
  const copyFit = await dialog.locator(".copy-field").evaluate((field) => {
    const [input, copy] = [field.querySelector(".input"), field.querySelector(".icon-button")].map((el) => el.getBoundingClientRect());
    return { size: [copy.width, copy.height], top: copy.top - input.top, bottom: input.bottom - copy.bottom, end: input.right - copy.right };
  });
  check(copyFit.size[0] === copyFit.size[1] && [copyFit.top, copyFit.bottom, copyFit.end].every((d) => Math.abs(d - 2) < 0.5), "Copy in the field's middle: square, 2 in from its top, bottom and end", copyFit);
  await dialog.locator(".copy-field").click({ position: { x: 1, y: 1 } });
  const cornerCopies = await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field .icon-button")?.getAttribute("aria-label") === "Copied", null, { timeout: 3000 }).then(() => true, () => false);
  check(cornerCopies, "clicked at its very corner, it copies too");

  const checkAccessPrompt = async (row, action, title, description) => {
    await settingsAction(page, row, action);
    const alert = page.getByRole("alertdialog");
    await alert.waitFor();
    const prompt = [await alert.locator(".alert-title").textContent(), await alert.locator(".alert-description").textContent()];
    check(same(prompt, [title, description]), `${action} explains whose access will end`, prompt);
    const primary = alert.locator(".alert-buttons :is(.primary, .danger)");
    check(await primary.evaluate(ring), `${action} opens over the invite dialog with its own ring on the main action`);
    await alert.getByRole("button", { name: "Cancel" }).click();
    await alert.waitFor({ state: "detached" });
  };
  const originalLink = await field.inputValue();
  await checkAccessPrompt(dialog.locator(".setting:has(.copy-field)"), "Reset link", "Reset the invite link?", "The current link will stop working.");
  await checkAccessPrompt(dialog.locator(".share-member", { hasText: "Sam Rivera" }), "Remove member", "Remove Sam Rivera?", "Sam Rivera will lose access to Acme. Are you sure you want to continue?");
  check(await dialog.isVisible() && (await field.inputValue()) === originalLink && await dialog.locator(".share-member", { hasText: "Sam Rivera" }).isVisible(), "Cancel returns to Invite people with the link and member unchanged");

  // ---- New team: a link at the buttons' left, on Done's line; it shows Settings › Team, its New team's field open, focused, in
  // the middle of the page, nothing lit (docs/design.md, Lit)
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
    const field = document.querySelector('.settings-section[data-section="share"] .share-new .share-new-form .input');
    const at = field?.getBoundingClientRect();
    const page = view.getBoundingClientRect();
    return { chosen: document.querySelector(".settings-nav-item[aria-current]")?.textContent, focused: !!field && document.activeElement === field, lit: document.querySelectorAll("[data-linked]").length, top: at?.top, bottom: at?.bottom, pageTop: page.top + fade, pageBottom: page.bottom - fade, scrolled: view.scrollTop, max: view.scrollHeight - view.clientHeight };
  });
  // In the page's middle, or as near as it scrolls: at the page's end, where New team is, the page scrolled as far as it goes.
  const off = (shown.top + shown.bottom) / 2 - (shown.pageTop + shown.pageBottom) / 2;
  const middle = Math.abs(off) <= 2 || (off > 0 && shown.scrolled >= shown.max - 1);
  check(shown.chosen === "Team" && shown.focused && shown.lit === 0 && middle && shown.scrolled > 0, "it opens Settings on Team, its New team's field open and focused in the middle of the page, nothing lit", shown);
  check(!(await page.locator(".connect-list :focus").count()), "the provider picker leaves the focus in the requested settings");
  // Escape, nothing typed: New team back, Settings still open.
  await page.keyboard.press("Escape");
  await settings.locator(".share-new").getByRole("button", { name: "New team", exact: true }).waitFor({ timeout: 3000 });

  // ---- Settings › Team: every team the account's in, as the switcher lists them; owners' controls on the one it owns alone
  const team = (teamId) => page.locator(`.team-settings[data-team="${teamId}"]`);
  const listed = await page.locator(".team-settings").evaluateAll((els) => els.map((el) => el.dataset.team));
  check(same(listed, [ACME, SIDE]), "Settings › Team lists every team the account's in, as the switcher does", listed);
  const teamName = (teamId) => team(teamId).locator(".setting").first();
  // Each row's own buttons, by name (no ⋯ of one anywhere: the user's call, Dec 20).
  const buttonsOf = (row) => row.locator(":scope > button, :scope > .share-end").evaluateAll((items) => items.map((b) => b.getAttribute("aria-label") ?? b.textContent.trim()));
  const controls = async (teamId) => ({
    // An owner's name a field typed in where it is; a member's, its words where that field is.
    name: await teamName(teamId).evaluate((row) => row.querySelector(".setting-field")?.value ?? row.querySelector(".setting-readonly")?.textContent),
    inputs: await team(teamId).locator("input:not([readonly])").count(),
    actions: await buttonsOf(teamName(teamId)),
    linkActions: await buttonsOf(team(teamId).locator(".setting:has(.copy-field)")),
    removes: await team(teamId).locator(".share-member").getByRole("button", { name: "Remove member", exact: true }).count(),
    addMember: await team(teamId).locator(".share-add > button").allTextContents(),
  });
  const owned = await controls(ACME);
  check(
    same(owned, { name: "Acme", inputs: 1, actions: [], linkActions: ["Reset link", "Lock link"], removes: PEOPLE.length, addMember: ["Add a member", "Delete team"] }),
    "Team owners rename the team where its name is, reset and lock the link beside it, remove others beside them; Add a member and Delete team, its last row",
    owned,
  );
  const joined = {
    ...await controls(SIDE),
    members: await team(SIDE).locator(".share-name").allTextContents(),
    link: await team(SIDE).locator(".copy-field input").inputValue(),
  };
  check(
    same(joined, { name: "Side project", inputs: 0, actions: [], linkActions: [], removes: 0, addMember: ["Add a member", "Leave team"], members: ["Lee Park", "Andrew"], link: `https://voideditor.com/join/invite-${SIDE.slice(-4)}` }),
    "Members can invite others, copy the invitation link and leave the team",
    joined,
  );
  await checkAccessPrompt(team(ACME).locator(".share-member", { hasText: "Sam Rivera" }), "Remove member", "Remove Sam Rivera?", "Sam Rivera will lose access to Acme. Are you sure you want to continue?");
  await checkAccessPrompt(team(SIDE).locator(".share-add"), "Leave team", "Leave Side project?", "You’ll lose access to Side project. Are you sure you want to continue?");
  // Add a member, its + where the avatars start, a row of its own under the last member (40 tall), the card's whole row (the
  // user's call, Dec 31: "the whole row should light up except if you're over the leave team"); Delete team at that row's right,
  // a button of its own over it, every box of the card ending where it does (the user's rules, Dec 20).
  at = await team(ACME).evaluate((el) => {
    const box = (e) => e.getBoundingClientRect();
    const [plus, add, last, person, end] = [el.querySelector(".share-add .add-row svg"), el.querySelector(".share-add .add-row"), [...el.querySelectorAll(".share-member")].at(-1), el.querySelector(".share-person"), el.querySelector(".share-add .share-end")].map(box);
    const rights = [el.querySelector(".setting-field"), el.querySelector(".copy-field"), el.querySelector(".share-end")].map((e) => Math.round(box(e).right));
    return { plusX: plus.x, personX: person.x, addMiddle: add.top + add.height / 2, lastBottom: last.bottom, wide: Math.round(add.width) === el.clientWidth, endRight: Math.round(end.right), rights };
  });
  check(
    near(at.plusX, at.personX) && near(at.addMiddle, at.lastBottom + 20) && at.wide && new Set(at.rights).size === 1,
    "Add a member sits under the last member, the card's whole row, its + where the avatars start; Delete team at its row's right, the name, the invite link and it ending on one edge",
    at,
  );
  // Pointed at anywhere but Delete team, the whole row's lit; at Delete team, Delete team alone.
  const lastRow = team(ACME).locator(".share-add");
  const rowAt = await lastRow.boundingBox();
  const endAt = await lastRow.locator(".share-end").boundingBox();
  const lit = () => lastRow.evaluate((row) => ({ row: getComputedStyle(row.querySelector(".add-row")).backgroundColor !== "rgba(0, 0, 0, 0)", end: row.querySelector(".share-end").matches(":hover") }));
  await page.mouse.move(endAt.x - 40, rowAt.y + rowAt.height / 2);
  const overRow = await lit();
  await page.mouse.move(endAt.x + endAt.width / 2, endAt.y + endAt.height / 2);
  const overEnd = await lit();
  check(overRow.row && !overRow.end && !overEnd.row && overEnd.end, "Add a member's row lit wherever it's pointed at, not while Delete team is", { overRow, overEnd });

  // ---- Lock link: right beside its owners' invite link (the user's call, Dec 20: "a lock symbol next to the invite link"),
  // Reset link at its left; a click locks it on the team at once (lock_invite), the same link still there, and unlocks it.
  const linkRow = (teamId) => team(teamId).locator(".setting:has(.copy-field)");
  const lockAt = await linkRow(ACME).evaluate((row) => {
    const box = (label) => row.querySelector(`[aria-label="${label}"]`).getBoundingClientRect();
    const [reset, lock, link] = [box("Reset link"), box("Lock link"), row.querySelector(".copy-field").getBoundingClientRect()];
    return { inOrder: reset.right <= lock.left && lock.right <= link.left, toLink: Math.round(link.left - lock.right) };
  });
  check(lockAt.inOrder && lockAt.toLink === 4, "Lock link right beside the invite link (4 from it), Reset link at its left", lockAt);
  const lockLink = (label) => linkRow(ACME).getByRole("button", { name: label, exact: true });
  const savedLock = () => cloud.db.orgs.find((o) => o.id === ACME).invite_locked;
  await lockLink("Lock link").click();
  await lockLink("Unlock link").waitFor({ timeout: 2000 }).catch(() => {});
  const lockedLink = { saved: savedLock(), unlock: await lockLink("Unlock link").count(), link: await linkRow(ACME).locator("input").inputValue() };
  check(same(lockedLink, { saved: true, unlock: 1, link: `https://voideditor.com/join/invite-${ACME.slice(-4)}` }), "Lock link: locked on the team, Unlock link in its place, the same link there", lockedLink);
  await lockLink("Unlock link").click();
  await lockLink("Lock link").waitFor({ timeout: 2000 }).catch(() => {});
  const unlocked = { saved: savedLock(), lock: await lockLink("Lock link").count() };
  check(same(unlocked, { saved: false, lock: 1 }), "Unlock link: the same link works again, Lock link back", unlocked);
  // Side project's owner (Lee) locks its link elsewhere: its members see that next time (Settings opened again, below).
  cloud.db.orgs.find((o) => o.id === SIDE).invite_locked = true;
  const create = await page.locator('.settings-section[data-section="share"] .share-new .button').textContent();
  const lastTeam = await page.evaluate(() => {
    const section = document.querySelector('.settings-section[data-section="share"]');
    return [...section.querySelectorAll(":scope > .team-settings, :scope > .share-new")].map((el) => el.className);
  });
  check(create === "New team" && lastTeam.at(-1).includes("share-new"), "last, after the teams: New team", { create, lastTeam });
  // Project settings open separately.
  const sections = await page.locator(".settings-nav-item .label").allTextContents();
  check(!sections.includes("demo") && !sections.includes("Project settings") && sections.at(-1) === "About", "Settings ends with About and has no separate project list", sections);

  // Both teams' projects are visible at once. Following a link opens the right team's settings, even before local setup.
  const projectLinks = (teamId) => team(teamId).locator(".team-projects .project-settings-link");
  const currentList = (teamId) => team(teamId).locator(".team-projects[data-current]");
  const projectPage = page.locator(".page.project-settings");
  await settings.locator(".settings-nav-item", { hasText: /^Team$/ }).click();
  await currentList(ACME).waitFor();
  const tool = projectLinks(SIDE).filter({ hasText: /^tool$/ });
  await tool.waitFor();
  const local = await projectLinks(ACME).allTextContents();
  const shared = await projectLinks(SIDE).allTextContents();
  check(same(local.sort(), ["No project", "demo"]) && same(shared, ["No project", "tool"]), "Projects appear under their own team, No project under each (Andrew's, 0.2.46)", { local, shared });
  check((await tool.locator("svg.lucide-settings").count()) === 1, "A gear identifies the project settings link");
  const toolRow = tool.locator("..");
  const noProject = projectLinks(SIDE).filter({ hasText: /^No project$/ });
  const divider = (row) => row.evaluate((el) => getComputedStyle(el).backgroundImage !== "none");
  const afterProjects = team(SIDE).locator(".team-projects + .setting");
  await noProject.hover();
  check(!(await divider(noProject.locator(".."))) && !(await divider(toolRow)) && await divider(afterProjects), "No project hides only the dividers touching its highlight");
  await toolRow.hover();
  check(!(await divider(toolRow)) && !(await divider(afterProjects)), "the last project's highlight ends flush above the next setting");
  const [row, link, name, arrow] = await Promise.all(
    [toolRow, tool, tool.locator(".label"), tool.locator("svg.lucide-chevron-right")].map((el) => el.boundingBox()),
  );
  check(
    near(link.x, row.x) && near(link.width, row.width) && near(link.height, 40) && near(arrow.x - name.x - name.width, 8) &&
      near(link.y + link.height / 2, arrow.y + arrow.height / 2) && !(await settings.locator(".team-project-row button:not(.project-settings-link)").count()),
    "a project row has one full-width link with a chevron beside the name and no secondary menu",
    { row, link, name, arrow },
  );
  await team(SIDE).locator(".team-project-label").hover();
  check(await divider(toolRow) && await divider(afterProjects), "leaving the project rows restores both dividers");
  await tool.click({ position: { x: link.width - 5, y: link.height / 2 } });
  await projectPage.waitFor();
  check((await projectPage.locator(".project-settings-title").textContent()) === "tool" && (await projectPage.locator(".settings-section").last().getByRole("button", { name: "Delete…", exact: true }).count()) === 1,
    "clicking the far edge opens that team's project settings with Delete project at the bottom");
  await projectPage.locator(".page-back").click();
  await projectPage.waitFor({ state: "detached" });
  await currentList(SIDE).waitFor();
  check((await settings.locator(".settings-nav-item[aria-current]").textContent()) === "Team", "Back returns to Team");
  await projectLinks(ACME).filter({ hasText: /^demo$/ }).click();
  await projectPage.waitFor();
  check((await projectPage.locator(".project-settings-title").textContent()) === "demo", "A link in the first team opens that team's project");
  await projectPage.locator(".page-back").click();
  await projectPage.waitFor({ state: "detached" });
  await currentList(ACME).waitFor();

  // ---- Renaming, rare: typed over only once Edit's pressed, in place (no box, its text where its words were, all of it picked
  // out), Edit gone meanwhile. Escape puts it back, Settings still open; Enter saves it, shown at once (no frame of the old
  // name), the switcher's too; a click away saves it too.
  const nameRow = teamName(ACME);
  const nameField = nameRow.locator(".setting-field");
  const NAME = `.team-settings[data-team="${ACME}"] > .setting:first-child > .setting-field`;
  // Its name a field at its row's right, typed in where it is (no Edit: the user's call, Dec 20: "JUST LET ME EDIT IT").
  await nameRow.scrollIntoViewIfNeeded();
  await nameField.click();
  await nameField.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  const escaped = { open: await settings.count(), name: await nameField.inputValue(), saved: cloud.db.orgs.find((o) => o.id === ACME).name };
  check(same(escaped, { open: 1, name: "Acme", saved: "Acme" }), "Escape: the name as it was, Settings still open", escaped);
  await nameField.click();
  await nameField.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
  await page.keyboard.type("Acme Labs");
  const saying = page.evaluate(saysOf, [NAME, 800]);
  await page.keyboard.press("Enter");
  const shownName = await saying;
  await page.waitForFunction(() => document.querySelector(".team-switcher .label")?.textContent === "Acme Labs", null, { timeout: 5000 }).catch(() => {});
  const entered = { frames: [...new Set(shownName)], saved: cloud.db.orgs.find((o) => o.id === ACME).name, switcher: await page.locator(".team-switcher .label").textContent() };
  check(same(entered, { frames: ["Acme Labs"], saved: "Acme Labs", switcher: "Acme Labs" }), "Enter: saved, its new name shown at once (no frame of the old), the team switcher's too", entered);
  await nameField.click();
  await nameField.press(process.platform === "darwin" ? "Meta+a" : "Control+a");
  await page.keyboard.type("Acme");
  await page.locator('.settings-section[data-section="share"] > .settings-heading').click();
  await page.waitForFunction(() => document.querySelector(".team-switcher .label")?.textContent === "Acme", null, { timeout: 5000 }).catch(() => {});
  const away = { name: await nameField.inputValue(), saved: cloud.db.orgs.find((o) => o.id === ACME).name };
  check(same(away, { name: "Acme", saved: "Acme" }), "a click away saves it too", away);

  // ---- Add a member: its team's invite link focused, its outline saying so (never a ring: docs/design.md, Lit); out of sight,
  // brought to the page's middle first (Acme's, its row scrolled to the page's top, its members between it and its link); in
  // sight, focused where it is, nothing scrolled (Side project's, its row at the page's foot, its two members over it). The
  // ring a project's row had on the way back from its settings, above, out first.
  await page.waitForFunction(() => !document.querySelector("[data-linked]"), null, { timeout: 5000 }).catch(() => {});
  const addMember = (teamId) => team(teamId).locator(".share-add .add-row");
  const INVITE = (teamId) => `.team-settings[data-team="${teamId}"] .copy-field > .input`;
  await addMember(ACME).evaluate((el) => el.scrollIntoView({ block: "start" }));
  const hidden = await page.evaluate(shownLink, INVITE(ACME));
  await addMember(ACME).click();
  const brought = await page.evaluate(shownLink, INVITE(ACME));
  check(!hidden.inSight && brought.focused && brought.litCount === 0 && brought.inSight && centered(brought), "Add a member: its team's invite link, out of sight, brought to the page's middle and focused", { hidden, brought });
  await addMember(SIDE).evaluate((el) => el.scrollIntoView({ block: "end" }));
  const there = await page.evaluate(shownLink, INVITE(SIDE));
  await addMember(SIDE).click();
  const focusedThere = await page.evaluate(shownLink, INVITE(SIDE));
  check(there.inSight && focusedThere.focused && focusedThere.litCount === 0 && focusedThere.scrolled === there.scrolled, "in sight: focused where it is, nothing scrolled", { there, focusedThere });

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
  // Side project's link, locked by its owner: its members see the lock right beside it, muted, and no button.
  const sideLock = linkRow(SIDE).locator('.setting-state[aria-label="Locked"]');
  await sideLock.waitFor({ timeout: 5000 }).catch(() => {});
  const seenLocked = { lock: await sideLock.count(), buttons: await buttonsOf(linkRow(SIDE)), color: await sideLock.evaluate((el) => getComputedStyle(el).color).catch(() => null), muted: await mutedNow(page) };
  check(seenLocked.lock === 1 && same(seenLocked.buttons, []) && seenLocked.color === seenLocked.muted, "a link its team's owner locked: its members see the lock beside it, muted, no button", seenLocked);
  cloud.db.org_members.find((m) => m.org_id === SIDE && m.user_id === ME).role = "owner";
  await settingsAction(page, team(ACME).locator(".share-add"), "Delete team");
  const ask = page.locator(".alert");
  await ask.waitFor();
  const asked = [await ask.locator(".alert-title").textContent(), await ask.locator(".alert-description").textContent()];
  // As GitHub has it: Delete's off till the team's name is typed, exactly.
  const typing = ask.getByRole("textbox");
  check(await typing.evaluate(ring), "Delete Acme? starts with the ring on the field for the team's name");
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
    lastRow: await team(SIDE).locator(".share-add > button").allTextContents(),
    renamable: await teamName(SIDE).locator(".setting-field").count(),
  };
  check(
    same(after, { asked: ["Delete Acme?", "This will delete everything in the team, and can't be undone. Are you sure?"], gone: true, listed: [SIDE], shown: "Side project", lastRow: ["Add a member"], renamable: 1 }),
    "asked first; then gone for everyone, the other team shown; the account's only team, though it owns it, has no Delete",
    after,
  );

  // ---- New team: in its place, a field for the team's name, focused, and Create team (primary) beside it, on its line. Escape:
  // New team back, Settings still open; Create team with nothing typed: nothing made, New team back; a name typed, Create team
  // makes it, its maker its owner, the team shown.
  const newTeam = page.locator('.settings-section[data-section="share"] .share-new');
  const teamsMade = () => cloud.db.orgs.length;
  const madeBefore = teamsMade();
  const opening = await newTeam.getByRole("button", { name: "New team" }).boundingBox();
  // Its + on the rows' words' edge (an Add's row, not a box: the user's rule, Dec 20), where the field's box starts.
  const plusX = await newTeam.getByRole("button", { name: "New team" }).locator("svg").evaluate((el) => el.getBoundingClientRect().x);
  await newTeam.getByRole("button", { name: "New team" }).click();
  await newTeam.locator("form").waitFor({ timeout: 3000 }).catch(() => {});
  const form = await newTeam.evaluate((el) => {
    const [field, create] = [el.querySelector("input"), el.querySelector("form .button")].map((e) => e && { box: e.getBoundingClientRect(), text: e.textContent, primary: e.matches(".primary"), focused: e === document.activeElement, label: e.getAttribute("aria-label") });
    return { field: field && { x: field.box.x, middle: field.box.y + field.box.height / 2, h: field.box.height, focused: field.focused, label: field.label }, create: create && { x: create.box.x, middle: create.box.y + create.box.height / 2, text: create.text, primary: create.primary } };
  });
  check(
    !!form.field && !!form.create && form.field.focused && form.field.label === "Team name" && form.create.text === "Create team" && form.create.primary && near(form.field.x, plusX) && near(form.field.middle, form.create.middle) && form.create.x > form.field.x && near(form.field.h, opening.height),
    "New team: a field for its name (focused, where New team was, as tall), Create team (primary) beside it",
    { opening, form },
  );
  await page.keyboard.type("Nope");
  await page.keyboard.press("Escape");
  await newTeam.getByRole("button", { name: "New team" }).waitFor({ timeout: 3000 }).catch(() => {});
  const escapedNew = { open: await settings.count(), form: await newTeam.locator("form").count(), made: teamsMade() - madeBefore };
  check(same(escapedNew, { open: 1, form: 0, made: 0 }), "Escape: New team back, nothing made, Settings still open", escapedNew);
  await newTeam.getByRole("button", { name: "New team" }).click();
  await newTeam.getByRole("button", { name: "Create team" }).click();
  await newTeam.getByRole("button", { name: "New team" }).waitFor({ timeout: 3000 }).catch(() => {});
  await sleep(300);
  const emptyNew = { form: await newTeam.locator("form").count(), made: teamsMade() - madeBefore };
  check(same(emptyNew, { form: 0, made: 0 }), "Create team with nothing typed: nothing made, New team back", emptyNew);
  await newTeam.getByRole("button", { name: "New team" }).click();
  await page.keyboard.type("Side B");
  await newTeam.getByRole("button", { name: "Create team" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".team-settings").length === 2 && document.querySelector(".team-switcher .label")?.textContent === "Side B", null, { timeout: 10000 }).catch(() => {});
  const made = cloud.db.orgs.find((o) => o.name === "Side B");
  const created = {
    owner: !!made && cloud.db.org_members.some((m) => m.org_id === made.id && m.user_id === ME && m.role === "owner"),
    listed: await page.locator(".team-settings").evaluateAll((els) => els.map((el) => el.dataset.team)),
    shown: await page.locator(".team-switcher .label").textContent(),
    form: await newTeam.locator("form").count(),
  };
  check(same(created, { owner: true, listed: [SIDE, made?.id], shown: "Side B", form: 0 }), "a name typed, Create team: the team made, theirs, listed, shown; New team back", created);

  // Settings stays open and focused as one teammate replaces another and a separate team approves our request.
  // The existing team's seat count doesn't change, so billing can't tell us its roster changed.
  const accepted = id(102);
  cloud.db.org_members = cloud.db.org_members.filter((m) => !(m.org_id === SIDE && m.user_id === LEE));
  cloud.db.org_members.push({ org_id: SIDE, user_id: PEOPLE[0].id, role: "member" });
  cloud.db.orgs.push({ id: accepted, name: "Design", sharing: true });
  cloud.db.org_members.push({ org_id: accepted, user_id: LEE, role: "owner" }, { org_id: accepted, user_id: ME, role: "member" });
  // Joined elsewhere, a team that shares (main/sharing.ts; the user's call, Dec 21: its owners decide, and joining is the
  // yes): nothing asked; listed, shared with (its invite link there) and shown.
  await Promise.all([
    team(SIDE).locator(".share-member").getByText(PEOPLE[0].display_name).waitFor({ timeout: 25_000 }),
    team(accepted).locator(".copy-field").waitFor({ timeout: 25_000 }),
  ]);
  const question = { asked: await page.getByRole("alertdialog").count(), listed: await team(accepted).count(), create: await team(accepted).locator("button", { hasText: "Create link…" }).count() };
  check(same(question, { asked: 0, listed: 1, create: 0 }), "a newly approved team that shares: listed and shared with at once (its invite link there), nothing asked", question);
  const refreshed = await team(SIDE).locator(".share-name").allTextContents();
  check(same(refreshed, ["Andrew", PEOPLE[0].display_name]), "the owner sees an updated member list without a change in seat count", refreshed);
  check(await page.locator(".team-switcher .label").textContent() === "Design", "joined: the selected team");

  // The team made here, shared with as its invite link's made (the Share dialog).
  await team(made.id).getByRole("button", { name: "Create link…", exact: true }).click();
  await page.getByRole("alertdialog", { name: "Share your work with Side B?" }).getByRole("button", { name: "Share", exact: true }).click();
  await team(made.id).locator(".copy-field").waitFor({ timeout: 10_000 });

  check(errors.length === 0, "no errors in the console", errors);
  await app.close();

  // ---- Usage data: each once, in order (Side project's joined as the app first saw it, Design's as it was approved), and
  // nothing of the teams'; the link copied twice, as it was (by Copy, then at the field's very corner). Opened again, the teams
  // it's in aren't joined again.
  const teamEvents = () => posthog.events.map((e) => e.event).filter((name) => /team|invite/.test(name));
  const sent = teamEvents();
  check(same(sent, ["team_joined", "invite_link_copied", "invite_link_copied", "team_created", "team_joined", "team_sharing_on"]), "usage data: teams joined, a link copied (twice, as it was), a team made and shared with, once each", sent);
  const reads = () => cloud.requests.filter((r) => r === "POST rpc/my_orgs").length;
  const readBefore = reads();
  const again = await launch();
  await (await again.firstWindow()).waitForSelector(".team-switcher", { timeout: 20000 });
  for (let i = 0; i < 200 && reads() === readBefore; i++) await sleep(50);
  await sleep(500);
  await again.close();
  const opens = posthog.events.filter((e) => e.event === "app_opened").length;
  check(reads() > readBefore && opens === 2 && same(teamEvents(), sent), "opened again, its teams read again: none counted as joined twice", { opens, events: teamEvents() });
  const all = posthog.bodies.map((b) => b.text).join("\n");
  const leaks = [ACME, SIDE, accepted, made.id, "Acme", "Side project", "Side B", "/join/"].filter((s) => all.includes(s));
  check(leaks.length === 0, "no team's name, ID or link in anything sent", leaks);
  posthog.server.close();
  cloud.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
