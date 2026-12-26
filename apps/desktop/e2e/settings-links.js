// Links into Settings (docs/design.md, Lit), driven in the built app, hidden, with --mock-ai: each opens Settings with what it
// points at in the middle of its page (as near as the page scrolls) and lights it, the button it asks to press: a ring round
// it flashing once, on from the start, its background its own; a link while another's lit moves the light. Every link there is: the
// model menu's + › Add provider, Providers' Add a provider; Invite people…'s New team, Team's New team; an error's words that
// say where in Settings, a chat's Interrupted line's or a popup's: a signed-out coding agent's "Settings › Providers", its Sign
// in (its row's; its form's, opened, where it has none). With no provider: the input box's Add provider, and a failed reply's
// "in Settings", Add a provider too. No frame on the way to one flashes or jumps (lib/frames.js). Opening a project from Settings preserves its exact position on return.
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
 * In the page: what's lit ([data-linked]): how many are; the one's words, its section, how far its middle is from Settings'
 * page's middle, how far the page's scrolled of as far as it goes; its light's timing and what it changes (its keyframes').
 */
function litNow() {
  const all = [...document.querySelectorAll("[data-linked]")];
  const view = document.querySelector(".settings-page");
  const el = all[0];
  if (!el || !view) return { count: all.length };
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  const anim = el.getAnimations().find((a) => a.animationName === "linked");
  const timing = anim?.effect.getComputedTiming();
  const frames = anim?.effect.getKeyframes() ?? [];
  return {
    count: all.length,
    text: (el.textContent || el.getAttribute("placeholder") || "").trim(),
    section: el.closest("[data-section]")?.dataset.section,
    off: Math.round((box.top + box.height / 2 - (port.top + port.height / 2)) * 10) / 10,
    scrolled: view.scrollTop,
    max: view.scrollHeight - view.clientHeight,
    times: timing?.iterations,
    each: timing?.duration,
    changes: [...new Set(frames.flatMap((f) => Object.keys(f).filter((k) => !["offset", "computedOffset", "easing", "composite"].includes(k))))].sort(),
    chosen: document.querySelector(".settings-nav-item[aria-current]")?.textContent,
  };
}

/** Its middle at the page's middle (to a pixel or two), or the page as far as it scrolls that way. */
const centered = (at) => Math.abs(at.off) <= 2 || (at.off < 0 && at.scrolled <= 1) || (at.off > 0 && at.scrolled >= at.max - 1);

/**
 * In the page: the light on what's lit, followed each frame from its start (put back to it: by now it may be partway through)
 * till it's out (8 s at most): how many times its ring came on (its outline's color from clear to not), ms to its first coming
 * on, ms to its going out (no data-linked), and every background it had.
 */
function lightTimes() {
  return new Promise((resolve) => {
    const el = document.querySelector("[data-linked]");
    const anim = el?.getAnimations().find((a) => a.animationName === "linked");
    if (!el || !anim) return resolve(null);
    anim.currentTime = 0;
    const litAt = performance.now();
    const solid = (color) => !/^rgba\(.*, 0\)$|transparent/.test(color);
    let on = false;
    let flashes = 0;
    let first = null;
    const backgrounds = new Set();
    const tick = () => {
      const now = Math.round(performance.now() - litAt);
      const style = getComputedStyle(el);
      backgrounds.add(style.backgroundColor);
      if (!el.hasAttribute("data-linked")) return resolve({ flashes, first, out: now, backgrounds: [...backgrounds] });
      const ring = style.outlineStyle === "solid" && solid(style.outlineColor);
      if (ring && !on) flashes++;
      if (ring && first === null) first = now;
      on = ring;
      if (now > 8000) return resolve({ flashes, first, out: null, backgrounds: [...backgrounds] });
      requestAnimationFrame(tick);
    };
    tick();
  });
}

/** What's lit, `text`, in `section`, chosen as `chosen`: one thing alone, its ring flashing once, in the page's middle. */
async function litAt(page, what, { text, section, chosen }) {
  await page.waitForFunction((t) => [...document.querySelectorAll("[data-linked]")].some((el) => (el.textContent || el.getAttribute("placeholder") || "").trim() === t), text, { timeout: 5000 }).catch(() => {});
  const at = await page.evaluate(litNow);
  check(at.count === 1 && at.text === text && at.section === section && at.chosen === chosen, `${what}: Settings on ${chosen}, its ${text} lit, nothing else`, at);
  check(at.times === 1 && at.each === 900 && at.changes.length > 0 && at.changes.every((k) => k.startsWith("outline")), `${what}: a ring, flashing once, 0.9 s in all; nothing else of it changed (not its background)`, at);
  check(centered(at), `${what}: in the middle of the page, as near as it scrolls`, at);
  return at;
}

/** Its ring on from the start, once, then out (0.9 s: Andrew's call, Dec 22, "just have it flicker once"), its background its own throughout. */
async function litFor(page, what) {
  // Leave the pointer where it clicked: a hover change during the watch would paint a third frame.
  const times = await page.evaluate(lightTimes);
  check(
    !!times && times.flashes === 1 && times.first <= 50 && times.out >= 800 && times.out <= 1900 && times.backgrounds.length === 1,
    `${what}: its ring on from the start, once, then it's out (0.9 s), its background its own throughout`,
    times,
  );
}

const settingsShut = (page) => page.locator(".page.settings").waitFor({ state: "detached", timeout: 5000 });

/**
 * `link` followed: pointed at first, as a hand would (Settings read meanwhile), then clicked, every frame on the way the
 * one before or the one after it: nothing flashing, blank, late or jumping. Check the light inside the watch: by the time
 * it settles, every finite animation has ended and the app has removed data-linked.
 */
async function follow(page, what, link, lit) {
  await link.hover();
  const frames = await watch(page, async () => {
    await lit?.before?.();
    await link.click();
    if (!lit) return;
    await litAt(page, what, lit);
    await lit.during?.();
    await litFor(page, what);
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

/** The project list can be reached from its section or by scrolling. Back and Escape keep both the scroll and the chosen section. */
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
    if (exit === "Escape") {
      // A few lines up from the end, with the links still visible. Reopening the selected section would lose this offset.
      await view.evaluate((el) => { el.scrollTop -= 57; });
      await settings.locator('[data-section="share"][data-state="inactive"]').waitFor();
    }
    const before = await position();
    const link = settings.locator('.team-projects[data-current]').getByRole("button", { name: `Open ${name} settings`, exact: true });
    await follow(page, "Team › " + name, link);
    const title = await project.locator(".project-settings-title").textContent();
    check(title === name && (await settings.count()) === 1, name + " has its own page over the existing Settings page", title);
    if (exit === "Back") await project.locator(".page-back").click();
    else await page.keyboard.press("Escape");
    await project.waitFor({ state: "detached", timeout: 5000 });
    await settings.waitFor({ timeout: 5000 });
    const after = await position();
    check(before.top > 0 && before.top === after.top && before.section === after.section,
      exit + " returns to the exact position and selected section in Settings", { before, after });
  }
  await settings.locator(".page-back").click();
  await settingsShut(page);
}

/** With a provider, and in a team: the model menu's Add provider, Invite people…'s New team, a signed-out agent's popup. */
async function connected(world, options) {
  const { app, page, errors } = await launch(world, options);
  await page.locator(".team-switcher").waitFor({ timeout: 20000 });
  await projectLinks(page);
  await openChat(page);

  // ---- a coding agent signed out: its chat says where to sign in again, those words a link there
  const line = await failedReply(page, "fail signed out", interruptedLine(page, "Claude Code isn't signed in"));
  const words = await said(line);
  check(words.message === `Interrupted: ${SIGNED_OUT}` && JSON.stringify(words.links) === JSON.stringify(["Settings › Providers"]), "signed out: the chat says where to sign in again, Settings › Providers a link", words);
  await follow(page, "the chat's Settings › Providers", line.locator("button.link"), { text: "Sign in", section: "providers", chosen: "Providers" });
  await page.locator(".page-back").click();
  await settingsShut(page);

  // ---- an error popup's words too (a reply refused before it's begun), which stays over Settings, for the last of these
  const popup = page.locator('.error-popup[data-state="open"]', { hasText: "isn't signed in" });
  await refusingReplies(app, SIGNED_OUT, () => failedReply(page, "Hello again", popup));
  const popupWords = await said(popup.locator(".error-popup-message"));
  check(popupWords.message === SIGNED_OUT && JSON.stringify(popupWords.links) === JSON.stringify(["Settings › Providers"]), "an error popup's Settings › Providers is a link too", popupWords);

  // ---- the model menu's + › Add provider: Providers' Add a provider, every frame on the way the one before or after
  await page.locator('.thread-composer button[aria-label="Model"]').click();
  await page.locator('.model-menu-rail button[aria-label="Add provider"]').click();
  await follow(page, "the model menu's Add provider", page.locator(".menu .menu-item", { hasText: "Add provider" }), {
    text: "Add a provider", section: "providers", chosen: "Providers",
  });
  await page.keyboard.press("Escape");
  await settingsShut(page);

  // ---- Invite people…'s New team: Team's New team
  const invite = async () => {
    await page.locator(".team-switcher").click();
    await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
    await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field input")?.value.includes("/join/invite-"), null, { timeout: 10000 });
    return page.locator(".alert.invite .alert-aside");
  };
  await follow(page, "Invite people…'s New team", await invite(), { text: "New team", section: "share", chosen: "Team" });
  await page.keyboard.press("Escape");
  await settingsShut(page);

  // ---- a link while another's lit: New team lit, the popup's Settings › Providers clicked (over Settings); the light moves
  // to Claude Code's Sign in, its row's, New team out at once
  await (await invite()).click();
  const newTeam = page.locator('.settings-section[data-section="share"] .share-new .button');
  // Held lit as soon as it's lit (its light's 0.9 s, maybe less than following the next link takes), so it's lit as that's
  // followed.
  await newTeam.and(page.locator("[data-linked]")).evaluate((el) => el.getAnimations().forEach((a) => a.pause()));
  await litAt(page, "New team again", { text: "New team", section: "share", chosen: "Team" });
  let wasLit = null;
  await follow(page, "the popup's Settings › Providers, over Settings", popup.locator(".error-popup-message button.link"), {
    text: "Sign in", section: "providers", chosen: "Providers",
    before: async () => {
      wasLit = await newTeam.evaluate((el) => el.hasAttribute("data-linked"));
    },
    during: async () => {
      const out = await newTeam.evaluate((el) => ({ lit: el.hasAttribute("data-linked"), animations: el.getAnimations().length }));
      check(wasLit === true && !out.lit && out.animations === 0, "the light moved: New team, lit as the link was followed, out at once", { wasLit, ...out });
      check((await page.locator('.page.settings .provider-row[data-sign-in="Claude Code"] > .button.primary[data-linked]').count()) === 1, "Claude Code's row has its primary Sign in button lit");
    },
  });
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
  const add = { text: "Add a provider", section: "providers", chosen: "Providers" };
  await follow(page, "none connected, the input box's Add provider", page.locator('.thread-composer button.pill:has-text("Add provider")'), add);
  await page.keyboard.press("Escape");
  await settingsShut(page);

  const box = page.locator(".thread-composer [role=textbox]");
  await box.fill("Hello there");
  await box.press("Enter");
  await litAt(page, "none connected, a message sent", add);
  await page.keyboard.press("Escape");
  await settingsShut(page);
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
  await follow(page, "the chat's Settings, none connected", line.locator("button.link"), add);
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
