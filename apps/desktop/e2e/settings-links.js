// Links into Settings (docs/design.md, Lit), driven in the built app, hidden, with --mock-ai: each opens Settings on its page
// with what it asks for ready there, focused, in the middle of the page (as near as the page scrolls), not ringed (the
// user's call, Dec 31: "we way overuse that"). Every link there is: the model menu's + (Providers' list, open, its search
// focused); Invite people…'s New team (Team's New team's field, open); an error's words that say where in Settings, a chat's
// Interrupted line's or a popup's: a signed-out coding agent's "Settings › Providers", its Sign in (its row's; its form's,
// opened, where it has none). With no provider: the input box's Add provider, a message sent, and a failed reply's "in
// Settings": Providers' list, open. No frame on the way to one flashes or jumps (lib/frames.js). The rings left: a project's
// menus' Project settings (the sidebar's ⋯, its board's) ring its row in Team's list, in the page's middle; a project opened
// from there keeps Settings' exact position on return, and rings that project's row again.
// Usage: node e2e/settings-links.js
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch, registry } = require("./lib/world");
const { watch, describe } = require("./lib/frames");
const { interruptedLine, refusingReplies } = require("./lib/replyFailures");
const { fakeCloud } = require("./fakes/cloud");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 900)}`}`);
  if (!ok) failures++;
}

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ME = id(1);
const ACME = id(100);
// Acme's, enough members that Team's New team is well down the page.
const PEOPLE = ["Sam Rivera", "Priya Shah", "Ana Lopez", "Bo Chen", "Cy Diaz", "Dee Fox", "Eli Gray"].map((name, i) => ({ id: id(10 + i), display_name: name }));
const SEED = {
  profiles: [{ id: ME, display_name: "Andrew", email: "me@example.com" }, ...PEOPLE],
  orgs: [{ id: ACME, name: "Acme" }],
  org_members: [{ org_id: ACME, user_id: ME, role: "owner" }, ...PEOPLE.map((p) => ({ org_id: ACME, user_id: p.id, role: "member" }))],
};
const SIGNED_OUT = "Claude Code isn't signed in. Sign in again in Settings › Providers. (Not logged in · Please run /login)";

/**
 * In the page: what Settings shows as a link's followed (docs/design.md, Lit): the section chosen; what has the focus (its
 * text, or its placeholder, or its name); whether that's in the middle of the page (as near as it scrolls); and how many
 * things are lit, which is none: a link never rings what it points at.
 */
function shownNow() {
  const view = document.querySelector(".settings-page");
  const el = document.activeElement;
  if (!view || !el) return null;
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  return {
    chosen: document.querySelector(".settings-nav-item[aria-current]")?.textContent,
    focused: (el.textContent || el.getAttribute("placeholder") || el.getAttribute("aria-label") || "").trim(),
    section: el.closest("[data-section]")?.dataset.section,
    off: Math.round((box.top + box.height / 2 - (port.top + port.height / 2)) * 10) / 10,
    scrolled: view.scrollTop,
    max: view.scrollHeight - view.clientHeight,
    lit: document.querySelectorAll("[data-linked]").length,
  };
}

/** Its middle at the page's middle (to a pixel or two), or the page as far as it scrolls that way. */
const centered = (at) => Math.abs(at.off) <= 2 || (at.off < 0 && at.scrolled <= 1) || (at.off > 0 && at.scrolled >= at.max - 1);

/** Settings on `chosen`, `focused` focused (what the link asks for, ready), in the page's middle, nothing lit. */
async function readyAt(page, what, { focused, section, chosen }) {
  const ready = (at) => !!at && at.chosen === chosen && at.section === section && at.focused === focused;
  await page.waitForFunction((want) => {
    const el = document.activeElement;
    return document.querySelector(".settings-nav-item[aria-current]")?.textContent === want.chosen && (el?.textContent || el?.getAttribute("placeholder") || el?.getAttribute("aria-label") || "").trim() === want.focused;
  }, { focused, chosen }, { timeout: 5000 }).catch(() => {});
  const at = await page.evaluate(shownNow);
  check(ready(at), `${what}: Settings on ${chosen}, ${focused} focused, ready`, at);
  check(!!at && at.lit === 0, `${what}: nothing lit (a link never rings what it points at)`, at);
  check(!!at && centered(at), `${what}: in the middle of the page, as near as it scrolls`, at);
  return at;
}

const settingsShut = (page) => page.locator(".page.settings").waitFor({ state: "detached", timeout: 5000 });

/**
 * `link` followed: pointed at first, as a hand would (Settings read meanwhile), then clicked, every frame on the way the
 * one before or the one after it: nothing flashing, blank, late or jumping. What it opens checked inside the watch.
 */
async function follow(page, what, link, ready) {
  await link.hover();
  const frames = await watch(page, async () => {
    await ready?.before?.();
    await link.click();
    if (!ready) return;
    await readyAt(page, what, ready);
    await ready.during?.();
  }, { hoverLag: true, timeout: 8000 });
  check(frames.ok && frames.settled, `${what}: Settings shown at once, whole, nothing flashing or jumping`, frames.ok && frames.settled ? undefined : describe(frames));
}

/** The checkout's chat, on its own. */
async function openChat(page) {
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
}

/** `text` sent in the chat shown, and what says its reply failed (`where`), once it's there. */
async function failedReply(page, text, where) {
  await page.fill(".thread-composer [role=textbox]", text);
  await page.press(".thread-composer [role=textbox]", "Enter");
  await where.waitFor({ timeout: 15000 });
  return where;
}

/** An error's words, and which of them are a link. */
const said = (words) => words.evaluate((el) => ({ message: el.textContent, links: [...el.querySelectorAll("button.link")].map((b) => b.textContent) }));

/**
 * A project's settings opened from Team's list are over Settings, kept as it was: Back and Escape keep its scroll and the
 * chosen section, and ring the project's row there, where the user came back to (Lit: "when you click back, you can show the
 * indicator on it").
 */
async function projectLinks(page) {
  const settings = page.locator(".page.settings");
  const view = settings.locator(".settings-page");
  const project = page.locator(".page.project-settings");
  const position = () => view.evaluate((el) => ({
    top: el.scrollTop,
    section: el.querySelector('.settings-section[data-state="active"]').dataset.section,
  }));
  await page.locator(".sidebar-bottom .row-main", { hasText: /^Settings$/ }).click();
  await settings.locator(".settings-nav-item", { hasText: /^Team$/ }).click();
  await settings.locator('[data-section="share"][data-state="active"]').waitFor();
  for (const [name, exit] of [["shop", "Back"], ["blog", "Escape"]]) {
    // A few lines down the page, with the links still visible.
    if (exit === "Escape") await view.evaluate((el) => { el.scrollTop = Math.min(57, el.scrollHeight - el.clientHeight); });
    const before = await position();
    const link = settings.locator(".team-projects[data-current]").getByRole("button", { name: `Open ${name} settings`, exact: true });
    await follow(page, "Team › " + name, link);
    const title = await project.locator(".project-settings-title").textContent();
    check(title === name && (await settings.count()) === 1, name + " has its own page over the existing Settings page", title);
    if (exit === "Back") await project.locator(".page-back").click();
    else await page.keyboard.press("Escape");
    await project.waitFor({ state: "detached", timeout: 5000 });
    await settings.waitFor({ timeout: 5000 });
    const after = await position();
    const lit = await settings.evaluate((el) => [...el.querySelectorAll("[data-linked]")].map((row) => row.matches(".team-project-row") && row.querySelector("[data-project-id]")?.getAttribute("aria-label")));
    check(before.top === after.top && before.section === after.section, exit + " returns to the exact position and selected section in Settings", { before, after });
    check(JSON.stringify(lit) === JSON.stringify([`Open ${name} settings`]), exit + ": the project's row lit there, alone", lit);
    // Its ring out (3.2 s) before the next link's followed: a ring ending in the frames watched isn't that link's to show.
    await page.waitForFunction(() => !document.querySelector("[data-linked]"), null, { timeout: 6000 });
  }
  await settings.locator(".page-back").click();
  await settingsShut(page);
}

/**
 * In the page: what's ringed as a project's menus' Project settings is followed: how many things are, the section chosen,
 * the ringed one's project (a row of Team's list), its middle's distance from the page's, and its ring's timing.
 */
function ringNow() {
  const view = document.querySelector(".page.settings .settings-page");
  const all = [...document.querySelectorAll("[data-linked]")];
  const el = all[0];
  if (!view || !el) return { count: all.length };
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  const timing = el.getAnimations().find((a) => a.animationName === "linked-in")?.effect.getComputedTiming();
  return {
    count: all.length,
    chosen: document.querySelector(".page.settings .settings-nav-item[aria-current]")?.textContent,
    section: el.closest("[data-section]")?.dataset.section,
    row: el.matches(".team-projects[data-current] .team-project-row") && el.querySelector("[data-project-id]")?.getAttribute("aria-label"),
    off: Math.round((box.top + box.height / 2 - (port.top + port.height / 2)) * 10) / 10,
    scrolled: view.scrollTop,
    max: view.scrollHeight - view.clientHeight,
    times: timing?.iterations,
    each: timing?.duration,
  };
}

/**
 * A project's menus' Project settings, the sidebar's ⋯ and its board's: Settings on Team, the project's row in its list in the
 * page's middle (as near as it scrolls), ringed, nothing else (Mathew's call, Dec 31: "it should do what it did before with
 * shwing the outline on the project in settings"), every frame on the way the one before or after; its link opens the
 * project's settings over Settings, and Back rings the row again.
 */
async function projectMenus(page) {
  const settings = page.locator(".page.settings");
  const project = page.locator(".page.project-settings");
  const row = (name) => page.locator(".tree .row:not(.project-tasks .row)", { has: page.locator(`.row-main .label:text-is("${name}")`) });
  const ringOut = () => page.waitForFunction(() => !document.querySelector("[data-linked]"), null, { timeout: 6000 });
  const menus = [
    ["the sidebar's ⋯", "shop", async () => {
      await row("shop").hover();
      await row("shop").getByRole("button", { name: "More", exact: true }).click();
    }],
    ["the board's ⋯", "blog", async () => {
      await row("blog").locator(".row-main").click();
      await page.locator(".kanban .board-more").click();
    }],
  ];
  for (const [menu, name, open] of menus) {
    const what = `${menu}'s Project settings`;
    await open();
    const item = page.getByRole("menuitem", { name: /^Project settings/ });
    await item.hover();
    let at = null;
    const frames = await watch(page, async () => {
      await item.click();
      await page.waitForFunction(() => !!document.querySelector(".page.settings .team-project-row[data-linked]"), null, { timeout: 5000 }).catch(() => {});
      at = await page.evaluate(ringNow);
    }, { hoverLag: true, timeout: 8000 });
    check(!!at && at.count === 1 && at.chosen === "Team" && at.section === "share" && at.row === `Open ${name} settings`, `${what}: Settings on Team, ${name}'s row ringed, nothing else`, at);
    check(!!at && at.times === 1 && at.each === 3200, `${what}: its ring once, 3.2 s in all`, at);
    check(!!at && centered(at), `${what}: its row in the middle of the page, as near as it scrolls`, at);
    check(frames.ok && frames.settled, `${what}: Settings shown at once, whole, nothing flashing or jumping`, frames.ok && frames.settled ? undefined : describe(frames));
    await ringOut();
    await settings.locator(".team-projects[data-current]").getByRole("button", { name: `Open ${name} settings`, exact: true }).click();
    await project.waitFor({ timeout: 5000 });
    const title = await project.locator(".project-settings-title").textContent();
    check(title === name && (await settings.count()) === 1, `${what}: its row opens ${name}'s settings over Settings`, title);
    await project.locator(".page-back").click();
    await project.waitFor({ state: "detached", timeout: 5000 });
    await page.waitForFunction(() => !!document.querySelector(".page.settings .team-project-row[data-linked]"), null, { timeout: 3000 }).catch(() => {});
    const back = await page.evaluate(ringNow);
    check(back.count === 1 && back.chosen === "Team" && back.row === `Open ${name} settings`, `${what}: Back returns to Team, ${name}'s row ringed again`, back);
    await ringOut();
    await settings.locator(".page-back").click();
    await settingsShut(page);
  }
}

/** With a provider, and in a team: the model menu's +, Invite people…'s New team, a signed-out agent's popup. */
async function connected(world, options) {
  const { app, page, errors } = await launch(world, options);
  await page.locator(".team-switcher").waitFor({ timeout: 20000 });
  await projectLinks(page);
  await projectMenus(page);
  await openChat(page);

  // ---- a coding agent signed out: its chat says where to sign in again, those words a link there, to its Sign in, focused
  const line = await failedReply(page, "fail signed out", interruptedLine(page, "Claude Code isn't signed in"));
  const words = await said(line);
  check(words.message === `Interrupted: ${SIGNED_OUT}` && JSON.stringify(words.links) === JSON.stringify(["Settings › Providers"]), "signed out: the chat says where to sign in again, Settings › Providers a link", words);
  const signIn = { focused: "Sign in", section: "providers", chosen: "Providers" };
  await follow(page, "the chat's Settings › Providers", line.locator("button.link"), {
    ...signIn,
    during: async () => check((await page.locator('.page.settings .provider-row[data-sign-in="Claude Code"] > .button.primary:focus').count()) === 1, "it's Claude Code's row's primary Sign in that's focused"),
  });
  await page.locator(".page-back").click();
  await settingsShut(page);

  // ---- an error popup's words too (a reply refused before it's begun), which stays over Settings, for the last of these
  const popup = page.locator('.error-popup[data-state="open"]', { hasText: "isn't signed in" });
  await refusingReplies(app, SIGNED_OUT, () => failedReply(page, "Hello again", popup));
  const popupWords = await said(popup.locator(".error-popup-message"));
  check(popupWords.message === SIGNED_OUT && JSON.stringify(popupWords.links) === JSON.stringify(["Settings › Providers"]), "an error popup's Settings › Providers is a link too", popupWords);

  // ---- the model menu's +: Providers, their list open, its search focused (the user's call, Dec 31: "the added provider
  // thing should start opened"), every frame on the way the one before or after
  await page.locator('.thread-composer button[aria-label="Model"]').click();
  await follow(page, "the model menu's +", page.locator('.model-menu-rail button[aria-label="Add provider"]'), { focused: "Search providers", section: "providers", chosen: "Providers" });
  // Escape steps back out of the list first, then shuts Settings.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settingsShut(page);

  // ---- Invite people…'s New team: Team's New team's field, open and focused
  const invite = async () => {
    await page.locator(".team-switcher").click();
    await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
    await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field input")?.value.includes("/join/invite-"), null, { timeout: 10000 });
    return page.locator(".alert.invite .alert-aside");
  };
  await follow(page, "Invite people…'s New team", await invite(), { focused: "Team name", section: "share", chosen: "Team" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await settingsShut(page);

  // ---- a link while Settings is open on another page: New team's field open on Team's, the popup's Settings › Providers
  // clicked (over Settings): Providers' page, Claude Code's Sign in focused; the popup stays, for Retry once signed in
  await (await invite()).click();
  await readyAt(page, "New team again", { focused: "Team name", section: "share", chosen: "Team" });
  await follow(page, "the popup's Settings › Providers, over Settings", popup.locator(".error-popup-message button.link"), signIn);
  check((await popup.count()) === 1, "the popup stays, for Retry once signed in");
  await page.locator(".page-back").click();
  await settingsShut(page);
  await app.close();
  return errors;
}

/** With no provider: the input box's Add provider pill; a message sent, which stays in the box; a failed reply's "Add a provider in Settings…". */
async function noProvider(world, options) {
  // Never connected, not only lost: one lost stays, disabled (e2e/agent-sign-in.js).
  for (const file of ["api-keys.json", "known-providers.json"]) fs.rmSync(path.join(world.DATA, file));
  const { app, page, errors } = await launch(world, options);
  await openChat(page);
  const list = { focused: "Search providers", section: "providers", chosen: "Providers" };
  const shut = async () => {
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await settingsShut(page);
  };
  await follow(page, "none connected, the input box's Add provider", page.locator('.thread-composer button.pill:has-text("Add provider")'), list);
  await shut();

  const box = page.locator(".thread-composer [role=textbox]");
  await box.fill("Hello there");
  await box.press("Enter");
  await readyAt(page, "none connected, a message sent", list);
  await shut();
  check((await box.innerText()).trim() === "Hello there", "none connected, what was sent is still in the box");
  await box.fill("");

  // A reply asked for all the same (its provider gone as it's sent): refused, its chat saying why.
  await page.evaluate(async (text) => {
    const { threads } = await window.api.getState();
    const { id } = threads.find((t) => t.title === "Add the checkout flow");
    await window.api.sendMessage(id, text, []);
    await window.api.reply(id).catch(() => {});
  }, "Hello there");
  const line = interruptedLine(page, "Add a provider");
  await line.waitFor({ timeout: 15000 });
  const words = await said(line);
  check(words.message === "Interrupted: Add a provider in Settings to get replies." && JSON.stringify(words.links) === JSON.stringify(["Settings"]), "no provider: the chat says to add one in Settings, Settings a link", words);
  await follow(page, "the chat's Settings, none connected", line.locator("button.link"), list);
  await app.close();
  return errors;
}

(async () => {
  const world = seed("settings-links");
  // Signed in to a stand-in cloud, in Acme; Plugins' registry here (Settings reads it).
  const cloud = await fakeCloud(SEED);
  cloud.signIn(world.DATA, ME);
  fs.writeFileSync(path.join(world.DATA, "team.json"), JSON.stringify({ current: ACME }));
  const plugins = await registry();
  const options = { registryUrl: plugins.url, extra: { VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" } };
  const errors = [...(await connected(world, options)), ...(await noProvider(world, options))];
  cloud.close();
  plugins.close();
  check(errors.length === 0, "no errors in the page", errors.slice(0, 10));
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
