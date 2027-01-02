// Every control on a screen, each one pointed at, clicked (pressed again to put it back, a menu's every item picked, a
// dialog cancelled), right-clicked or double-clicked as it takes it, typed in; every frame of each watched (frames.js).
// What's a control: whatever the app handles a click, press, double-click or right-click on (React's own props on the
// element say so), and every button, tab, link, field and menu item; each kind once or a few times (a row among rows).
const { watch: watchFrames, settle, describe, BUSY } = require("./frames");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// What comes as it's printed, not as it's drawn: a shell's lines (e2e/flicker.js's arrive() looks at a terminal's start).
const ARRIVING = ".xterm-rows, .xterm-helper-textarea";
// Each watched till what it leads to is in, however long that takes, where the page says it's busy till then (a search's
// results: what's typed shown at once, they a while after): never the next control's.
const watch = (page, act, options = {}) => watchFrames(page, act, { skip: ARRIVING, busy: BUSY, ...options });
/** Once `test` (async) holds, or it's said it didn't. */
async function until(test, ms, what) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test().catch(() => false)) return;
    await sleep(25);
  }
  throw new Error(`${what} didn't show`);
}

/** In the page: window.__crawl, which finds the controls in `roots` and where to click each. */
function finder() {
  if (window.__crawl) return;
  // A class that's what a control is now (picked, open), not what it is.
  const STATE = /^(selected|open|on|active|current|checked|expanded|dragging|done|unread|busy|running|focused|disabled|hovered|shown|empty|stuck|cut|picked|over)$/;
  // Where it is on the screen: the first of these it's in.
  const PLACES = ".menu, .alert, [role=dialog], .page.settings, .sidebar, .main-header, .side, .kanban .new-chat, .kanban, .thread-composer, .composer, .messages, .bot-page, .page, main";
  const props = (el) => {
    for (const key in el) if (key.startsWith("__reactProps$")) return el[key];
    return null;
  };
  const NATIVE = "button, a[href], summary, select, [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=switch], [role=checkbox], [role=radio], [role=treeitem], [role=link], input[type=checkbox], input[type=radio]";
  const FIELD = "input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), textarea:not(.xterm-helper-textarea), [contenteditable=true]";
  const words = (el) => (el.innerText ?? el.textContent ?? "").replace(/\s+/g, " ").trim();
  const nameOf = (el) => el.getAttribute("aria-label") || el.getAttribute("title") || words(el).slice(0, 40) || el.getAttribute("placeholder") || el.className.toString().split(" ")[0] || el.localName;
  /**
   * Where a click lands on it: its middle, if that's it (or something in it) and in sight; or one shown only while what it's in
   * is pointed at (a row's ⋯), whatever's under it there being what it's in.
   */
  const spot = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 3 || r.height < 3) return null;
    const x = Math.min(Math.max(r.left + r.width / 2, 1), innerWidth - 2);
    const y = Math.min(Math.max(r.top + Math.min(r.height / 2, 14), 1), innerHeight - 2);
    if (r.bottom < 1 || r.right < 1 || r.top > innerHeight - 2 || r.left > innerWidth - 2) return null;
    const top = document.elementFromPoint(x, y);
    if (!top) return null;
    if (el === top || el.contains(top)) return { x: Math.round(x), y: Math.round(y) };
    const hidden = getComputedStyle(el).visibility === "hidden";
    if (hidden && top.contains(el) && !top.matches("body, main, .main, .page, .kanban, .thread, .messages, .messages-inner, .side, .side-body")) return { x: Math.round(x), y: Math.round(y), hidden: true };
    return null;
  };
  const kindOf = (el) => {
    const place = el.closest(PLACES);
    const where = place ? (place.matches(".menu") ? "menu" : place.className.toString().split(" ").filter((c) => !STATE.test(c)).join(".") || place.localName) : "page";
    const cls = [...el.classList].filter((c) => !STATE.test(c)).sort().join(".");
    const label = (el.getAttribute("aria-label") ?? "").replace(/\d+/g, "#");
    // Include the row's state so the crawl checks actions for each task status.
    const data = [el.dataset.sideTab, el.dataset.section, el.dataset.part, el.closest("[data-status]")?.getAttribute("data-status")].map((v) => v ?? "").join(",");
    // Few words (a button's, a section's name) tell one from another of its kind; many are its content.
    const said = words(el);
    const short = !label && said.length <= 24 ? said.replace(/\d+/g, "#") : "";
    return [where, el.localName, el.getAttribute("role") ?? "", cls, label, data, short].join("|");
  };
  window.__crawl = {
    /** The controls under `roots` (not under `skip`): kind, which one of its kind, name, what it takes, where to click. */
    controls(roots, skip) {
      const out = [];
      const nth = new Map();
      const seen = new Set();
      for (const root of roots.flatMap((s) => [...document.querySelectorAll(s)])) {
        for (const el of [root, ...root.querySelectorAll("*")]) {
          if (seen.has(el)) continue;
          seen.add(el);
          if (skip && el.closest(skip)) continue;
          if (el.closest("[data-frames-probe], #frames-test, .tooltip")) continue;
          const p = props(el);
          const takes = [];
          if (el.matches(FIELD)) takes.push("type");
          else if (p?.onClick || p?.onPointerDown || p?.onMouseDown || el.matches(NATIVE)) takes.push("click");
          if (p?.onDoubleClick) takes.push("double");
          if (p?.onContextMenu) takes.push("right");
          if (!takes.length) continue;
          if (el.matches(":disabled, [aria-disabled=true], [data-disabled]")) continue;
          const at = spot(el);
          if (!at) continue;
          const kind = kindOf(el);
          // Its words tell one apart from another of its kind, where there are few: a menu's items, Settings' sections.
          const name = nameOf(el);
          const n = nth.get(kind) ?? 0;
          nth.set(kind, n + 1);
          // A disclosure button only expands and collapses content, whatever it's named.
          const disclosure = el.hasAttribute("aria-expanded") && !el.hasAttribute("aria-haspopup");
          out.push({ kind, n, name, takes, ...at, field: el.matches(FIELD), disclosure, text: words(el).slice(0, 40) });
        }
      }
      return out;
    },
    /** Where the `n`th control of `kind` under `roots` is now, if it's there. */
    find(roots, skip, kind, n) {
      return this.controls(roots, skip).find((c) => c.kind === kind && c.n === n) ?? null;
    },
    /** What floats over the page: menus, dialogs. */
    popups: () => [...document.querySelectorAll(".menu, .alert, [role=dialog], [role=alertdialog]")].filter((el) => el.getBoundingClientRect().width > 0).length,
  };
}

/**
 * Goes over `screen`: shown by `enter` (and again whenever `here`, whether it's shown, stops holding), its controls under
 * `roots` (not under `skip`) found, each done as it takes it, every frame watched; `check(ok, what, got)` told each. Its
 * `deny`, what's named so isn't done (it can't be undone); `most`, how many of a kind (2); `slow`, pickers whose pick the
 * system applies a frame or two after (the theme), by name; `items`, how many of a menu's items (14). `tried` and `menus`,
 * the kinds and menus done already, on screens before: not done again.
 */
async function crawl(page, screen, check, { typing = true, hover = true, tried = new Set(), menus = new Set() } = {}) {
  const { name, roots, skip = null, deny = null, most = 2 } = screen;
  const skipped = [];
  const kinds = new Map();
  let done = 0;
  const ensure = async () => {
    await page.evaluate(finder);
    // Wait for any reply to finish before watching the next control.
    await page.waitForFunction(() => window.api.getState().then((s) => s.replying.length === 0), null, { timeout: 30000, polling: 200 }).catch(() => {});
    if (!(await screen.here().catch(() => false))) {
      await closePopups(page);
      if (!(await screen.here().catch(() => false))) await screen.enter();
      await until(screen.here, 15000, screen.name);
      await sleep(300);
    }
  };
  await screen.enter();
  await until(screen.here, 15000, screen.name);
  await sleep(500);
  const lines = await page.evaluate(emptyLines, false);
  check(!lines.length, `${name}: each line saying there's nothing plain, none drawn as one of what there's none of`, lines.length ? lines : undefined);
  let empty = 0;
  for (let round = 0; round < 400; round++) {
    await ensure();
    let controls = await page.evaluate(([r, s]) => window.__crawl.controls(r, s), [roots, skip]);
    // None (something over the page as it goes): a moment, then the screen shown again.
    if (!controls.length && empty++ < 2) {
      await sleep(500);
      await closePopups(page);
      await screen.enter();
      await until(screen.here, 15000, screen.name);
      await sleep(300);
      controls = await page.evaluate(([r, s]) => window.__crawl.controls(r, s), [roots, skip]);
    }
    if (!round && !controls.length) throw new Error(`No controls found under ${roots.join(", ")}`);
    if (process.env.CRAWL_DEBUG) console.log(`  [${name}] round ${round}: ${controls.length} controls: ${controls.map((c) => `${c.name}#${c.n}${tried.has(`${c.kind}#${c.n}`) ? "✓" : ""}`).join(" | ").slice(0, 3000)}`);
    // A few of each kind (rows among rows): the first ones.
    const untried = controls.filter((c) => !tried.has(`${c.kind}#${c.n}`) && c.n < most);
    const next = untried[0];
    if (!next) break;
    tried.add(`${next.kind}#${next.n}`);
    kinds.set(next.kind, (kinds.get(next.kind) ?? 0) + 1);
    const label = `${name}: ${next.name}${next.n ? ` (${next.n + 1})` : ""}`;
    const denied = deny && !next.disclosure && new RegExp(deny, "i").test(next.name);
    if (denied) {
      skipped.push(next.name);
      continue;
    }
    try {
      await exercise(page, { ...screen, ensure, menus, check }, next, label, check, { typing, hover });
      done++;
    } catch (err) {
      check(false, `${label}: could be done`, err.message.split("\n")[0]);
    }
    // A copy's check goes back by itself (1.5s on), and what's lit goes out (Lit: Team's Add a member lights its invite link,
    // 2.4s on): gone before another control's watched, where it'd land as that one's (Copy's own Copied, done next, aside).
    await page.waitForFunction((copy) => !document.querySelector("[data-linked]") && (copy || !document.querySelector('[aria-label="Copied"]')), next.name === "Copy", { timeout: 5000 }).catch(() => {});
  }
  await closePopups(page);
  return { done, skipped, kinds: kinds.size };
}

/**
 * The lines saying there's nothing (`.empty`, `.empty-state`, `.command-empty`) in the last menu or dialog open (`popup`) or
 * the page, drawn as one of what they say there's none of (docs/design.md, Empty): outlined, on a background, shadowed,
 * faded, an entry or a button, disabled; and a menu's disabled entries saying there's nothing (No …: that's its `empty` line,
 * no entry). Each its words and what's wrong.
 */
function emptyLines(popup) {
  const root = popup ? [...document.querySelectorAll(".menu, .alert, [role=dialog], [role=alertdialog]")].at(-1) : document.body;
  if (!root) return [];
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
  const clear = (color) => color === "transparent" || /^rgba\(.*,\s*0\)$/.test(color);
  const words = (el) => `"${el.textContent.replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  const wrong = [];
  for (const el of root.querySelectorAll(".empty, .empty-state, .command-empty")) {
    if (!shown(el)) continue;
    const s = getComputedStyle(el);
    const why = [];
    if (["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== "none" && !clear(s[`border${side}Color`]))) why.push("outlined");
    if (!clear(s.backgroundColor) || s.backgroundImage !== "none") why.push("on a background");
    if (s.boxShadow !== "none") why.push("shadowed");
    if (parseFloat(s.opacity) < 1) why.push("faded");
    if (el.closest("[role^=menuitem], [role=option], [role=button], button, a[href]")) why.push("an entry or a button");
    if (el.closest('[data-disabled]:not([data-disabled="false"]), [aria-disabled="true"]')) why.push("disabled");
    if (why.length) wrong.push(`${words(el)}: ${why.join(", ")}`);
  }
  for (const el of root.querySelectorAll('[role^=menuitem][data-disabled]:not([data-disabled="false"]), [role=option][aria-disabled="true"]')) {
    if (shown(el) && /^(no|nothing|none)\b/i.test(el.textContent.trim())) wrong.push(`${words(el)}: a disabled entry saying there's nothing (an Empty line, never an entry)`);
  }
  return wrong;
}

/**
 * What in the last menu open is wider than its room (docs/design.md, Menu): the menu, or a list in it, that would scroll
 * sideways (what's cut short by design, its words ending in an ellipsis, isn't one; nor words hidden but read out); an entry
 * whose insides run past its edge. A small thing drawn past its own box on purpose (an icon at 150%) is neither. Each its
 * words and by how much.
 */
function sideways() {
  const root = [...document.querySelectorAll(".menu")].at(-1);
  if (!root) return [];
  const words = (el) => `"${el.textContent.replace(/\s+/g, " ").trim().slice(0, 40)}"`;
  const wrong = [];
  for (const el of [root, ...root.querySelectorAll("*")]) {
    if (!(el instanceof HTMLElement) || el.clientWidth === 0) continue;
    const s = getComputedStyle(el);
    // Words hidden but read out: clipped away (a clip-path, or the older clip a search list's label has: cmdk's).
    if (!["auto", "scroll", "hidden"].includes(s.overflowX) || s.textOverflow === "ellipsis" || s.clipPath !== "none" || s.clip !== "auto") continue;
    const over = el.scrollWidth - el.clientWidth;
    if (over > 1) wrong.push(`${words(el)} (${el.className}): scrolls ${over}px sideways`);
  }
  for (const el of root.querySelectorAll("[role^=menuitem], [role=option], .menu-item, [cmdk-item]")) {
    const over = el.scrollWidth - el.clientWidth;
    if (el.clientWidth > 0 && over > 1) wrong.push(`${words(el)}: its insides ${over}px past its edge`);
  }
  return wrong;
}

/**
 * The numbers beside an open file's lines (CodeMirror's) that aren't level with them, each by how much; null with no file open.
 * Placed wrong and left so, they never move, so no frame's odd: the watch sees them only if they're put right a moment after.
 */
function numbersOff() {
  // The message box is CodeMirror's too, with no numbers.
  const editor = [...document.querySelectorAll(".file-editor .cm-editor")].find((el) => el.checkVisibility());
  if (!editor) return null;
  const top = (el) => el.getBoundingClientRect().top;
  // The first isn't a line's: it's hidden, and keeps them as wide as the widest.
  const numbers = [...editor.querySelectorAll(".cm-lineNumbers .cm-gutterElement")].slice(1);
  return [...editor.querySelectorAll(".cm-line")].flatMap((line, i) => {
    if (!numbers[i]) return [`no number beside "${line.textContent.slice(0, 40)}"`];
    const off = Math.round(top(numbers[i]) - top(line));
    return off ? [`${numbers[i].textContent}: ${Math.abs(off)}px ${off > 0 ? "below" : "above"} its line`] : [];
  });
}

/** Every popup closed (Escape, as many as there are), unwatched. */
async function closePopups(page) {
  for (let i = 0; i < 4; i++) {
    const open = await page.evaluate(() => window.__crawl?.popups() ?? 0).catch(() => 0);
    if (!open) return;
    await page.keyboard.press("Escape");
    // Gone (its closing eased out), or a moment for whatever's left of it.
    await page.waitForFunction((n) => (window.__crawl?.popups() ?? 0) < n, open, { timeout: 250, polling: "raf" }).catch(() => {});
  }
}

/** The control `c` pointed at, then done as it takes it; each watched, and what it opens gone through. */
async function exercise(page, screen, c, label, check, { typing, hover }) {
  const { roots, skip } = screen;
  const where = async () => page.evaluate(([r, s, k, n]) => window.__crawl.find(r, s, k, n), [roots, skip, c.kind, c.n]);
  const result = (r, what) => check(r.ok && r.settled, `${label}: ${what}`, r.ok && r.settled ? undefined : describe(r));
  // Pointed at: nothing flashes as it's hovered.
  let at = await where();
  if (!at) return;
  if (hover) result(await watch(page, () => page.mouse.move(at.x, at.y)), "pointed at");
  else await page.mouse.move(at.x, at.y);
  if (c.field) {
    if (typing) await type(page, c, label, result, where);
    return;
  }
  for (const how of c.takes) {
    at = await where();
    if (!at) {
      await screen.ensure();
      at = await where();
      if (!at) return;
    }
    // Pointed at first, as a hand would (what shows on hover shown), then pressed.
    await page.mouse.move(at.x, at.y);
    await settle(page, { skip: ARRIVING });
    const popups = await page.evaluate(() => window.__crawl.popups());
    const press = how === "right" ? () => page.mouse.click(at.x, at.y, { button: "right" }) : how === "double" ? () => page.mouse.dblclick(at.x, at.y) : () => page.mouse.click(at.x, at.y);
    // What it opens may be under the still pointer (a task's page, its board panel's rows where the board's were): the
    // browser's :hover moves there a frame after, not the app's (lib/frames.js).
    const follow = how === "click" && screen.afterClick?.[c.name];
    const r = await watch(page, follow ? () => press().then(follow.wait) : press, { hoverLag: true, stops: follow?.stops, minStop: follow?.minStop });
    result(r, how === "right" ? "right-clicked" : how === "double" ? "double-clicked" : "clicked");
    const off = await page.evaluate(numbersOff);
    if (off) check(!off.length, `${label}: the open file's lines each level with their number`, off);
    const opened = (await page.evaluate(() => window.__crawl.popups())) > popups;
    if (opened) await popup(page, screen, c, label, how, result);
    else if (r.changed && (await screen.here().catch(() => false))) {
      // Done again, it's back as it was (a fold opened and closed, a switch on and off), where it's still there.
      const again = await where();
      if (again && how === "click" && Math.abs(again.x - at.x) < 2 && Math.abs(again.y - at.y) < 2) {
        await settle(page, { skip: ARRIVING });
        const back = await watch(page, () => page.mouse.click(again.x, again.y));
        result(back, "clicked again");
        if ((await page.evaluate(() => window.__crawl.popups())) > popups) await closeWatched(page, label, result);
      }
    } else if (await page.evaluate(() => window.__crawl.popups())) await closeWatched(page, label, result);
    // Typing goes elsewhere after a click: nothing's left focused for the next.
    await page.evaluate(() => document.activeElement?.blur?.());
    await screen.ensure();
  }
}

/** What's open, closed by Escape, watched. */
async function closeWatched(page, label, result) {
  result(await watch(page, () => page.keyboard.press("Escape"), { hoverLag: true }), "closed by Escape");
  await closePopups(page);
}

// A menu's items, and the one of them that's picked (a picker's value, a radio item's), in the last menu or dialog open. Each
// named by its words as a screen reader has them: not its key (Keys, hidden from it), so a name ends where its words do (DENY's
// whole names; one that asks first, ending in …).
const ITEMS = "[role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]";
function itemsOf(sel) {
  const open = [...document.querySelectorAll(".menu, .alert, [role=dialog], [role=alertdialog]")].at(-1);
  if (!open) return [];
  const menu = open.matches(".menu");
  const words = (el) => {
    const text = (el.innerText || "").trimEnd();
    const key = el.querySelector(":scope > kbd")?.innerText.trim() ?? "";
    return key && text.endsWith(key) ? text.slice(0, -key.length) : text;
  };
  return [...open.querySelectorAll(menu ? sel : "button")]
    .filter((el) => !el.matches(":disabled, [aria-disabled=true], [data-disabled]"))
    .map((el, i) => {
      const r = el.getBoundingClientRect();
      const picked = el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-checked") === "true" || el.hasAttribute("data-checked");
      return { i, name: (el.getAttribute("aria-label") || words(el) || "").replace(/\s+/g, " ").trim().slice(0, 40), menu, sub: el.getAttribute("aria-haspopup") === "menu", picked, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    });
}

/**
 * A menu or dialog `c` opened: Escape shuts it; each of its items (or a dialog's Cancel) pointed at and picked, it opened
 * again first; a submenu's too (pointed at its item, it opens beside it); then the item that was picked (a picker's value),
 * picked again, so it's as it was. `path`: the submenus' items pointed at to get to this one.
 */
async function popup(page, screen, c, label, how, result, path = []) {
  const items = await page.evaluate(itemsOf, ITEMS);
  const lines = await page.evaluate(emptyLines, true);
  const wide = await page.evaluate(sideways);
  if (!path.length) await closeWatched(page, label, result);
  else await closePopups(page);
  // A menu gone through already (a row's right-click menu is its ⋯'s; rows alike have menus alike): its opening and closing
  // looked at, its items not again.
  const menu = `${path.length}|${items.map((i) => `${i.name}${i.picked ? "*" : ""}`).join("|")}`;
  if (screen.menus?.has(menu)) return;
  screen.menus?.add(menu);
  screen.check?.(!lines.length, `${label}: what it opens says there's nothing plainly, never as an entry`, lines.length ? lines : undefined);
  screen.check?.(!wide.length, `${label}: what it opens is never wider than its room: it never scrolls sideways, its entries' words cut short instead`, wide.length ? wide : undefined);
  const deny = screen.deny ? new RegExp(screen.deny, "i") : null;
  // A menu's picked item (a dialog's switches aren't picked again: only its way out is pressed).
  const was = items.find((i) => i.picked && i.menu);
  // The menu at `path` opened again: the control pressed, each submenu's item pointed at.
  const reopen = async () => {
    await screen.ensure();
    const at = await page.evaluate(([r, s, k, n]) => window.__crawl.find(r, s, k, n), [screen.roots, screen.skip, c.kind, c.n]);
    if (!at) return false;
    await page.mouse.move(at.x, at.y);
    await settle(page, { skip: ARRIVING });
    if (how === "right") await page.mouse.click(at.x, at.y, { button: "right" });
    else if (how === "double") await page.mouse.dblclick(at.x, at.y);
    else await page.mouse.click(at.x, at.y);
    await settle(page, { skip: ARRIVING });
    for (const step of path) {
      const sub = (await page.evaluate(itemsOf, ITEMS))[step];
      if (!sub) return false;
      await page.mouse.move(sub.x, sub.y);
      await page.waitForFunction((n) => window.__crawl.popups() > n, path.indexOf(step) + 1, { timeout: 2000 }).catch(() => {});
      await settle(page, { skip: ARRIVING });
    }
    return true;
  };
  const pick = async (item, what) => {
    if (!(await reopen())) return false;
    const now = (await page.evaluate(itemsOf, ITEMS))[item.i];
    if (!now) {
      await closePopups(page);
      return false;
    }
    // A submenu opens a moment after its item's pointed at (Radix's, so the pointer can cross to it): one stop on the way.
    result(await watch(page, () => page.mouse.move(now.x, now.y), { stops: item.sub ? 1 : 0 }), `${item.name}: pointed at`);
    if (item.sub) {
      // Its items, one level down.
      if (path.length < 1) await popup(page, screen, c, `${label} › ${item.name}`, how, result, [...path, item.i]);
      await closePopups(page);
      return true;
    }
    const before = await page.evaluate(() => window.__crawl.popups());
    // What the system applies (the theme: the window's colors come a frame or two after it's picked): one stop on the way.
    // A theme picked: its name a frame, the pointer's :hover under the shut menu the next (the browser's), then the window
    // recolored (main's, a moment on): two stops on the way, neither the app's to draw sooner.
    const slow = screen.slow?.[c.name] ? { stops: 2, minStop: 0 } : {};
    result(await watch(page, () => page.mouse.click(now.x, now.y), { hoverLag: true, ...slow }), `${item.name}: ${what}`);
    // What it opened (a dialog asking first): shut as it would be.
    const after = await page.evaluate(() => window.__crawl.popups());
    if (after > 0 && after >= before) await closeWatched(page, `${label} › ${item.name}`, result);
    else await closePopups(page);
    await page.evaluate(() => document.activeElement?.blur?.());
    return true;
  };
  for (const item of items.slice(0, screen.items ?? 14)) {
    // A dialog: only its way out (Cancel, Close, Not now). A menu: every item but those that can't be undone.
    if (!item.menu && !/^(cancel|close|not now|back|done|ok|got it)$/i.test(item.name)) continue;
    if (item.menu && deny?.test(item.name) && !/…$/.test(item.name)) continue;
    if (!(await pick(item, "picked"))) return;
  }
  // What was picked, picked again: the priority it had.
  if (was && !was.sub && !(deny?.test(was.name) && !/…$/.test(was.name))) {
    await reopen();
    const now = await page.evaluate(itemsOf, ITEMS);
    const changed = !now[was.i]?.picked;
    await closePopups(page);
    if (changed) await pick(was, "picked again");
  }
}

/**
 * A field: clicked into, two letters typed, a line (where it takes one), and deleted; each keystroke watched, with what it
 * leads to (Plugins' search: its results, once its wait's up and the registry's replied, the page busy till then).
 */
async function type(page, c, label, result, where) {
  const at = await where();
  if (!at) return;
  result(await watch(page, () => page.mouse.click(at.x, at.y)), "clicked into");
  const multi = await page.evaluate(() => document.activeElement?.matches("textarea, [contenteditable=true]") ?? false);
  const focused = await page.evaluate(() => !!document.activeElement && document.activeElement !== document.body);
  if (!focused) return;
  // Letters, a line where it takes one, each taken back; then, in a box, a / (its commands' menu, where it has one) and back.
  const typed = multi ? ["a", "b", "Shift+Enter", "c"] : ["a", "b"];
  const keys = [...typed, ...typed.map(() => "Backspace"), ...(multi ? ["/", "Backspace"] : [])];
  for (const key of keys) result(await watch(page, () => (key.length === 1 ? page.keyboard.type(key) : page.keyboard.press(key))), `typed ${key}`);
  await page.evaluate(() => document.activeElement?.blur?.());
  await sleep(100);
}

module.exports = { crawl, finder, closePopups };
