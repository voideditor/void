// Links into Settings (docs/design.md, Lit), driven in the built app, hidden, with --mock-ai: each opens Settings with what it
// points at in the middle of its page (as near as the page scrolls) and lights it, the button it asks to press, on --flash
// for 5 s, then back to its own background over 1 s; a link while another's lit moves the light. Every link there is: the
// model menu's + › Add provider, Providers' Add a provider; Invite people…'s New team, Team's New team; an error popup's
// words that say where in Settings: a signed-out coding agent's "Settings › Providers", its Sign in (its form opened). With
// no provider: the input box's Add provider, and a reply's popup's "in Settings", Providers' list's search. No frame on the
// way to one flashes or jumps (lib/frames.js).
// Usage: node e2e/settings-links.js
const fs = require("node:fs");
const path = require("node:path");
const { seed, launch, registry } = require("./lib/world");
const { watch, describe } = require("./lib/frames");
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
 * page's middle, how far the page's scrolled of as far as it goes, its background and the --flash it's to be on.
 */
function litNow() {
  const all = [...document.querySelectorAll("[data-linked]")];
  const view = document.querySelector(".settings-page");
  const el = all[0];
  if (!el || !view) return { count: all.length };
  const box = el.getBoundingClientRect();
  const port = view.getBoundingClientRect();
  const probe = document.createElement("div");
  probe.style.cssText = `position:fixed;width:0;height:0;background-color:${getComputedStyle(el).getPropertyValue("--flash")}`;
  document.body.append(probe);
  const flash = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return {
    count: all.length,
    text: (el.textContent || el.getAttribute("placeholder") || "").trim(),
    section: el.closest("[data-section]")?.dataset.section,
    off: Math.round((box.top + box.height / 2 - (port.top + port.height / 2)) * 10) / 10,
    scrolled: view.scrollTop,
    max: view.scrollHeight - view.clientHeight,
    background: getComputedStyle(el).backgroundColor,
    flash,
    chosen: document.querySelector(".settings-nav-item[aria-current]")?.textContent,
  };
}

/** Its middle at the page's middle (to a pixel or two), or the page as far as it scrolls that way. */
const centered = (at) => Math.abs(at.off) <= 2 || (at.off < 0 && at.scrolled <= 1) || (at.off > 0 && at.scrolled >= at.max - 1);

/**
 * In the page: the light on what's lit, followed till it's out (12 s at most): ms from its being lit to its starting to fade
 * (its background no longer what it was lit on) and to its going out (no data-linked); its background then.
 */
function lightTimes() {
  return new Promise((resolve) => {
    const el = document.querySelector("[data-linked]");
    const anim = el?.getAnimations().find((a) => a.animationName === "linked");
    if (!el || !anim) return resolve(null);
    const litAt = performance.now() - Number(anim.currentTime);
    const lit = getComputedStyle(el).backgroundColor;
    let fading = null;
    const tick = () => {
      const now = Math.round(performance.now() - litAt);
      if (!el.hasAttribute("data-linked")) return resolve({ lit, fading, out: now, after: getComputedStyle(el).backgroundColor });
      if (fading === null && getComputedStyle(el).backgroundColor !== lit) fading = now;
      if (now > 12000) return resolve({ lit, fading, out: null });
      requestAnimationFrame(tick);
    };
    tick();
  });
}

/** What's lit, `text`, in `section`, chosen as `chosen`: one thing alone, on --flash, in the page's middle. */
async function litAt(page, what, { text, section, chosen }) {
  await page.waitForFunction((t) => [...document.querySelectorAll("[data-linked]")].some((el) => (el.textContent || el.getAttribute("placeholder") || "").trim() === t), text, { timeout: 5000 }).catch(() => {});
  const at = await page.evaluate(litNow);
  check(at.count === 1 && at.text === text && at.section === section && at.chosen === chosen, `${what}: Settings on ${chosen}, its ${text} lit, nothing else`, at);
  check(at.background === at.flash, `${what}: on --flash`, at);
  check(centered(at), `${what}: in the middle of the page, as near as it scrolls`, at);
  return at;
}

/** Lit 5 s, then back to its own background over 1 s, and out. */
async function litFor(page, what) {
  // Off the page's controls, so what it goes back to is its own background, not a hover's.
  await page.mouse.move(1, 1);
  const times = await page.evaluate(lightTimes);
  check(!!times && times.fading >= 4900 && times.fading <= 5800 && times.out >= 5900 && times.out <= 7000 && times.after !== times.lit, `${what}: lit 5 s, then fading back over 1 s, then out`, times);
}

const settingsShut = (page) => page.locator(".page.settings").waitFor({ state: "detached", timeout: 5000 });

/**
 * `link` followed: pointed at first, as a hand would (Settings read meanwhile), then clicked (`before` just before), every
 * frame on the way the one before or the one after it: nothing flashing, blank, late or jumping.
 */
async function follow(page, what, link, before = async () => {}) {
  await link.hover();
  const frames = await watch(page, async () => (await before(), await link.click()), { hoverLag: true, timeout: 8000 });
  check(frames.ok && frames.settled, `${what}: Settings shown at once, whole, nothing flashing or jumping`, frames.ok && frames.settled ? undefined : describe(frames));
}

/** The checkout's chat, on its own. */
async function openChat(page) {
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("shop")') }).click();
  await page.locator('.kanban .task-row[data-title="Add the checkout flow"]').click();
  await page.locator(".thread-composer textarea").waitFor();
}

/** `text` sent in the chat shown, and the popup saying its reply failed, once it's there. */
async function failedReply(page, text, why) {
  await page.fill(".thread-composer textarea", text);
  await page.press(".thread-composer textarea", "Enter");
  const popup = page.locator('.error-popup[data-state="open"]', { has: page.locator(".error-popup-title", { hasText: "Couldn’t finish the reply" }) }).filter({ hasText: why });
  await popup.waitFor({ timeout: 15000 });
  return popup;
}

/** The popup's words, and which of them are a link. */
const said = (popup) => popup.locator(".error-popup-message").evaluate((el) => ({ message: el.textContent, links: [...el.querySelectorAll("button.link")].map((b) => b.textContent) }));

/** With a provider, and in a team: the model menu's Add provider, Invite people…'s New team, a signed-out agent's popup. */
async function connected(world, options) {
  const { app, page, errors } = await launch(world, options);
  await page.locator(".team-switcher").waitFor({ timeout: 20000 });
  await openChat(page);

  // ---- a coding agent signed out: its reply's popup says where to sign in again, those words a link there
  const popup = await failedReply(page, "fail signed out", "isn't signed in");
  const words = await said(popup);
  check(words.message === SIGNED_OUT && JSON.stringify(words.links) === JSON.stringify(["Settings › Providers"]), "signed out: the popup says where to sign in again, Settings › Providers a link", words);

  // ---- the model menu's + › Add provider: Providers' Add a provider, every frame on the way the one before or after
  await page.locator('.thread-composer button[aria-label="Model"]').click();
  await page.locator('.model-menu-rail button[aria-label="Add provider"]').click();
  await follow(page, "the model menu's Add provider", page.locator(".menu .menu-item", { hasText: "Add provider" }));
  await litAt(page, "the model menu's Add provider", { text: "Add a provider", section: "providers", chosen: "Providers" });
  await litFor(page, "the model menu's Add provider");
  await page.keyboard.press("Escape");
  await settingsShut(page);

  // ---- Invite people…'s New team: Team's New team
  const invite = async () => {
    await page.locator(".team-switcher").click();
    await page.locator(".team-menu .menu-item", { hasText: "Invite people…" }).click();
    await page.waitForFunction(() => document.querySelector(".alert.invite .copy-field input")?.value.includes("/join/invite-"), null, { timeout: 10000 });
    return page.locator(".alert.invite .alert-aside");
  };
  await follow(page, "Invite people…'s New team", await invite());
  await litAt(page, "Invite people…'s New team", { text: "New team", section: "share", chosen: "Team" });
  await litFor(page, "Invite people…'s New team");
  await page.keyboard.press("Escape");
  await settingsShut(page);

  // ---- a link while another's lit: New team lit, the popup's Settings › Providers clicked (over Settings); the light moves
  // to Claude Code's Sign in, its form opened, New team out at once
  await (await invite()).click();
  await litAt(page, "New team again", { text: "New team", section: "share", chosen: "Team" });
  const newTeam = page.locator('.settings-section[data-section="share"] .share-new .button');
  let wasLit = null;
  await follow(page, "the popup's Settings › Providers, over Settings", popup.locator(".error-popup-message button.link"), async () => {
    wasLit = await newTeam.evaluate((el) => el.hasAttribute("data-linked"));
  });
  await litAt(page, "the popup's Settings › Providers", { text: "Sign in", section: "providers", chosen: "Providers" });
  const out = await newTeam.evaluate((el) => ({ lit: el.hasAttribute("data-linked"), animations: el.getAnimations().length }));
  check(wasLit === true && !out.lit && out.animations === 0, "the light moved: New team, lit as the link was followed, out at once", { wasLit, ...out });
  check((await page.locator('.page.settings form[aria-label="Connect Claude Code"]').count()) === 1, "Claude Code's form, open, its Sign in the button lit");
  check((await popup.count()) === 1, "the popup stays, for Retry once signed in");
  await litFor(page, "the popup's Settings › Providers");
  await page.locator(".page-back").click();
  await settingsShut(page);
  await app.close();
  return errors;
}

/** With no provider: the input box's Add provider pill; a reply's popup, "Add a provider in Settings…". */
async function noProvider(world, options) {
  fs.rmSync(path.join(world.DATA, "api-keys.json"));
  const { app, page, errors } = await launch(world, options);
  await openChat(page);
  await follow(page, "none connected, the input box's Add provider", page.locator('.thread-composer button.pill:has-text("Add provider")'));
  await litAt(page, "none connected, the input box's Add provider", { text: "Search providers", section: "providers", chosen: "Providers" });
  await litFor(page, "none connected, the input box's Add provider");
  await page.keyboard.press("Escape");
  await settingsShut(page);

  const popup = await failedReply(page, "Hello there", "Add a provider");
  const words = await said(popup);
  check(words.message === "Add a provider in Settings to get replies." && JSON.stringify(words.links) === JSON.stringify(["Settings"]), "no provider: the popup says to add one in Settings, Settings a link", words);
  await follow(page, "the popup's Settings, none connected", popup.locator(".error-popup-message button.link"));
  await litAt(page, "the popup's Settings, none connected", { text: "Search providers", section: "providers", chosen: "Providers" });
  await litFor(page, "the popup's Settings, none connected");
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
