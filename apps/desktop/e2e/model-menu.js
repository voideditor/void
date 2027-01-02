// The model menu's Effort (a menu of the model's levels) and Fast (a lightning bolt, filled while on), driven through the mock
// model (--mock-ai) in the built app, hidden, with a small models.dev catalog of its own and providers found in the
// environment: each shows only for a model that takes it; picked, it's kept for the model, the menu staying open; the pill
// says the model's effort after its name (picked, else its default) and a filled bolt while Fast is on; and each reply
// sends them as the model's package takes them (Anthropic's effort and speed, OpenAI's service tier, an OpenAI-compatible
// API's body, the AI SDK's `reasoning` for Google's). A model with levels but no default known says Default, and sends none
// till one's picked. It opens on the active model's provider unless All providers was chosen, in every
// chat's box, and after a restart. All providers first in that column with two or more; with one, none (it'd list the
// same), the rest of the menu as it is.
// Usage: node e2e/model-menu.js [shots-prefix]
const { _electron: electron } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP, shotPrefix } = require("./lib/scratch");
const PREFIX = shotPrefix();
const { savedChats } = require("./lib/saved");
const WORK = path.join(TMP, "model-menu");
const HOME = path.join(WORK, "home");
const DATA = path.join(WORK, "data");
const BIN = path.join(WORK, "bin");
const OUT = path.join(TMP, "shots");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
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

// ---- a catalog in models.dev's shape: fast modes as it says what they send, and efforts
fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [HOME, DATA, BIN, OUT]) fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(BIN, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
fs.writeFileSync(path.join(DATA, "setup.json"), JSON.stringify({ email: "t@example.com", at: Date.now() }));
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "no-project", name: "No project" }]));
const chat = (name, extra = {}) => ({ name, tool_call: true, ...extra });
const efforts = (...values) => ({ reasoning_options: [{ type: "effort", values }] });
const fast = (body) => ({ experimental: { modes: { fast: { provider: { body } } } } });
const LOW_TO_MAX = efforts("low", "medium", "high", "xhigh", "max");
const CATALOG = {
  anthropic: {
    id: "anthropic",
    name: "Anthropic",
    env: ["ANTHROPIC_API_KEY"],
    npm: "@ai-sdk/anthropic",
    // As models.dev has them (the app lists a provider's models from its catalog): the newest Opus first, so the default.
    models: {
      "claude-opus-5-5": chat("Claude Opus 5.5", { family: "claude-opus", ...LOW_TO_MAX, ...fast({ speed: "fast" }) }),
      "claude-fable-5-1": chat("Claude Fable 5.1", { family: "claude-fable", ...LOW_TO_MAX }),
      "claude-sonnet-5-5": chat("Claude Sonnet 5.5", { family: "claude-sonnet", ...LOW_TO_MAX }),
      "claude-haiku-5-5": chat("Claude Haiku 5.5", { family: "claude-haiku", ...LOW_TO_MAX }),
    },
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    env: ["OPENAI_API_KEY"],
    npm: "@ai-sdk/openai",
    models: {
      "gpt-6-astra": chat("GPT-6 Astra", { family: "gpt-astra", ...LOW_TO_MAX, ...fast({ service_tier: "priority" }) }),
      "gpt-6.1-sol": chat("GPT-6.1 Sol", { family: "gpt-sol", ...LOW_TO_MAX }),
      "gpt-6.1-terra": chat("GPT-6.1 Terra", { family: "gpt-terra", ...efforts("none", "low", "medium", "high", "xhigh", "max") }),
      "gpt-6-luna": chat("GPT-6 Luna", { family: "gpt-luna", ...efforts("none", "low", "medium", "high", "xhigh", "max") }),
    },
  },
  google: { id: "google", name: "Google", env: ["GOOGLE_GENERATIVE_AI_API_KEY"], npm: "@ai-sdk/google", models: { "gemini-4-pro": chat("Gemini 4 Pro", efforts("low", "high")) } },
  deepseek: {
    id: "deepseek",
    name: "DeepSeek",
    env: ["DEEPSEEK_API_KEY"],
    npm: "@ai-sdk/openai-compatible",
    api: "https://api.deepseek.com",
    models: {
      "deepseek-v4": chat("DeepSeek V4", { ...efforts("low", "medium", "high"), ...fast({ service_tier: "priority" }) }),
      "deepseek-lite": chat("DeepSeek Lite", { reasoning: false, ...efforts("low", "high") }),
      // A name longer than the menu is wide: cut short, said whole on hover.
      "deepseek-v4-preview": chat("DeepSeek V4 Extended Thinking Preview"),
    },
  },
};
const CATALOG_FILE = path.join(WORK, "api.json");
fs.writeFileSync(CATALOG_FILE, JSON.stringify(CATALOG));
const KEYS = { ANTHROPIC_API_KEY: "sk-ant-e2e", OPENAI_API_KEY: "sk-e2e", GOOGLE_GENERATIVE_AI_API_KEY: "g-e2e", DEEPSEEK_API_KEY: "ds-e2e" };

const readJson = (name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(DATA, name), "utf8"));
  } catch {
    return null;
  }
};
const threads = () => savedChats(DATA);

(async () => {
  const logs = [];
  /** The app on this test's data, its catalog and its keys (or some of them): again, on the same, after a restart. */
  const launch = async (keys = KEYS) => {
    const app = await electron.launch({
      executablePath: ELECTRON,
      args: [APP, "--hidden", "--mock-ai"],
      env: { ...process.env, HOME, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MODELS_PATH: CATALOG_FILE, VOID_PROVIDER_ENV: JSON.stringify(keys) },
      timeout: 30000,
    });
    const page = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 900));
    page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
    page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
    await page.waitForSelector(".sidebar");
    return { app, page };
  };
  const { app, page } = await launch();
  /** Both themes' pictures of the app (this first one, or `at`), named for what's in them. */
  const shot = async (name, at = { app, page }) => {
    if (!PREFIX) return;
    for (const mode of ["light", "dark"]) {
      await at.page.emulateMedia({ colorScheme: mode });
      await at.app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
      await sleep(300);
      const png = await at.app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage()).toPNG().toString("base64"));
      fs.writeFileSync(path.join(OUT, `${PREFIX}-${name}-${mode}.png`), Buffer.from(png, "base64"));
    }
    await at.page.emulateMedia({ colorScheme: "light" });
    await at.app.evaluate(({ nativeTheme }) => (nativeTheme.themeSource = "light"));
  };

  const pill = page.locator('.composer button[aria-label="Model"]');
  const menu = page.locator(".model-menu");
  const effortRow = menu.getByRole("menuitem", { name: /^Effort/ });
  const fastRow = menu.getByRole("menuitemcheckbox", { name: "Fast" });
  const pillText = async () => (await pill.innerText()).trim();
  /** The pill's bolt: there, filled, while the model's Fast is on. */
  const pillBolt = async () => ((await pill.locator(".pill-fast").count()) === 1 ? await pill.locator(".pill-fast").getAttribute("fill") : null);
  /** Fast's bolt in the menu: filled ("currentColor") while it's on, else "none". */
  const fastBolt = () => fastRow.locator("svg").getAttribute("fill");
  const openMenu = async () => {
    await pill.click();
    await menu.waitFor();
    await sleep(200);
  };
  /** Closed: picking leaves it open, so Escape (again, if a submenu took the first). */
  const closeMenu = async () => {
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached", timeout: 2000 }).catch(async () => {
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached", timeout: 2000 });
    });
  };
  /** Picks the chat's model in its menu, searched (with this many) among every provider's; the menu stays open, so it's closed after. */
  const pickModel = async (name) => {
    await openMenu();
    // The search keeps the provider picked: every one's, first.
    await menu.locator('.model-menu-rail button[aria-label="All providers"]').click();
    await menu.locator("input[cmdk-input]").fill(name);
    await menu.locator("[cmdk-item]").filter({ hasText: new RegExp(`^${name}$`) }).click();
    await until(async () => (await pillText()).startsWith(name), 3000);
    const open = await menu.isVisible();
    await closeMenu();
    return open;
  };
  /** Sends a command to the mock model, in the chat, and gives its reply. */
  const said = async (text) => {
    const before = threads()[0]?.messages.length ?? 0;
    await page.fill(".composer [role=textbox]", text);
    await page.press(".composer [role=textbox]", "Enter");
    return until(() => {
      const messages = threads()[0]?.messages ?? [];
      return messages.length >= before + 2 && messages.at(-1).role === "assistant" && messages.at(-1).text;
    }, 15000);
  };
  /** Effort's menu, opened by pointing at it: its levels, each its name, (Recommended) if it's the default, ✓ if picked. */
  const levels = async () => {
    await effortRow.hover();
    await page.locator(".effort-menu").waitFor({ timeout: 3000 });
    return page
      .locator(".effort-menu .menu-item")
      .evaluateAll((els) => els.map((el) => `${el.querySelector(".label").textContent}${el.querySelector(".menu-badge") ? " (Recommended)" : ""}${el.getAttribute("aria-checked") === "true" ? " ✓" : ""}`));
  };
  /**
   * Effort reached from the models over it, from their `from` side, down across to it as a hand goes, then on to its levels'
   * first: whether they stayed open all the way there, and which lit. Whichever way the pointer came in by, they should:
   * Radix's way to a submenu goes by which way the pointer's going, so its moves over Effort are left to it (taken, it went by
   * the way the pointer came in, and shut them whenever that wasn't toward them).
   */
  const reachLevels = async (from) => {
    await openMenu();
    const [eb, mb] = [await effortRow.boundingBox(), await menu.boundingBox()];
    await page.mouse.move(from === "left" ? mb.x + 14 : mb.x + mb.width - 14, eb.y - 60, { steps: 4 });
    await page.mouse.move(from === "left" ? eb.x + eb.width * 0.7 : eb.x + eb.width * 0.3, eb.y + eb.height / 2, { steps: 10 });
    const first = page.locator(".effort-menu .menu-item").first();
    const at = await first.boundingBox({ timeout: 2000 }).catch(() => null);
    const name = at && (await first.locator(".label").textContent());
    if (at) await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 14 });
    // Lit once the pointer's there (a moment, under load), or never, its levels shut.
    await until(async () => (await page.locator(".effort-menu .menu-item[data-highlighted]").count()) > 0 || (await page.locator(".effort-menu").count()) === 0, 2000);
    const got = { first: name, open: await page.locator(".effort-menu").count(), lit: await page.locator(".effort-menu .menu-item[data-highlighted]").allTextContents() };
    if (at && got.open) {
      // Leave straight up into empty space, without crossing another item that would close Effort on its own.
      await page.mouse.move(at.x + at.width / 2, Math.min(mb.y, at.y) - 16, { steps: 6 });
      const shut = await until(async () => (await page.locator(".effort-menu").count()) === 0, 2000);
      check(shut && (await menu.isVisible()), "leaving Effort's levels closes them and keeps the model menu open");
    }
    await closeMenu();
    return got;
  };
  /** A level picked in Effort's menu, as a hand goes there: across the menu toward it (a jump straight there closes it, as Radix reads it). */
  const pickLevel = async (name) => {
    await levels();
    const item = page.locator(".effort-menu .menu-item", { hasText: new RegExp(`^${name}`) });
    const box = await item.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await item.click();
  };

  // ---- the default model, Opus 5.5: its pill says its effort, its default; Effort, a menu of its levels; Fast's bolt, not filled
  await page.locator(".new-chat").waitFor();
  await until(async () => (await pill.count()) === 1 && (await pillText()) === "Claude Opus 5.5 Medium", 5000);
  check((await pillText()) === "Claude Opus 5.5 Medium" && (await pillBolt()) === null, "the default model, Opus 5.5: its pill its name, then its effort, its default; no bolt", await pillText());
  // ---- on the board, its box's pill near the window's right edge: the menu lines up with the pill's right edge, as every
  // menu from a button at the right of what it's in; Effort's levels at its right where there's room, else its left, in the
  // window; its providers' icons, a column at its left, each a filter
  await openMenu();
  await levels();
  const room = await page.evaluate(() => {
    const round = (r) => ({ left: Math.round(r.left), right: Math.round(r.right) });
    return { menu: round(document.querySelector(".model-menu").getBoundingClientRect()), levels: round(document.querySelector(".effort-menu").getBoundingClientRect()), pill: round(document.querySelector('.composer button[aria-label="Model"]').getBoundingClientRect()), window: innerWidth };
  });
  const beside = room.levels.left >= room.menu.right - 8 || room.levels.right <= room.menu.left + 8;
  check(Math.abs(room.menu.right - room.pill.right) <= 1 && beside && room.levels.left >= 0 && room.levels.right <= room.window, "near the window's edge, the menu lines up with its pill's right edge; Effort's levels beside it, in the window", room);
  // Beside the menu, 4 off its edge as its providers' card is at its other side (never over it); a level level with Effort:
  // the first, where there's room under it, else up a whole level at a time till it fits, in the window. The way there has
  // nothing else to point at: straight across from Effort, the pointer's on Effort or on its levels all the way.
  const levelsPlaced = () => page.evaluate(() => {
    const m = document.querySelector(".model-menu").getBoundingClientRect();
    const l = document.querySelector(".effort-menu").getBoundingClientRect();
    const e = [...document.querySelectorAll(".model-menu .menu-item")].find((el) => el.textContent.startsWith("Effort")).getBoundingClientRect();
    const rows = [...document.querySelectorAll(".effort-menu .menu-item")].map((el) => el.getBoundingClientRect());
    const level = rows.findIndex((r) => Math.abs(r.top - e.top) <= 1);
    const room = innerHeight - 6 >= e.top + rows.length * 24 + 5;
    const y = e.top + e.height / 2;
    const across = [];
    for (let x = Math.floor(e.right) - 2; x <= Math.ceil(l.left) + 8; x++) {
      const at = document.elementFromPoint(x, y);
      across.push(at?.closest(".effort-menu") ? "levels" : at?.closest(".model-menu .menu-item") ? "Effort" : "gap");
    }
    return { gap: Math.round(l.left - m.right), level, room, inWindow: l.top >= 0 && l.bottom <= innerHeight, gaps: across.filter((w) => w === "gap").length };
  });
  await until(async () => (await levelsPlaced()).level >= 0, 2000);
  const where = await levelsPlaced();
  check(where.gap === 4 && where.level >= 0 && (!where.room || where.level === 0) && where.inWindow && where.gaps === 0, "Effort's levels beside the menu, 4 off its edge; a level level with Effort (the first where there's room), in the window; nothing between them to point at", where);
  const faded = await menu.locator("[cmdk-item]").evaluateAll((els) => els.filter((el) => getComputedStyle(el).opacity !== "1").length);
  check(faded === 0, "the models at full strength (only what can't be chosen is faded)", faded);
  await shot("board-levels");
  await closeMenu();
  for (const from of ["left", "right"]) {
    const got = await reachLevels(from);
    check(got.open === 1 && same(got.lit, [got.first]), `Effort reached from the models at its ${from}, its levels at its left: they stay open all the way to their first, which lights`, got);
  }
  await openMenu();
  const rail = menu.locator(".model-menu-rail button");
  const railButton = (name) => menu.locator(`.model-menu-rail button[aria-label="${name}"]`);
  const pressed = (name) => railButton(name).getAttribute("aria-pressed");
  const headings = () => menu.locator("[cmdk-group-heading]").allInnerTexts();
  const railNames = await rail.evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  check(
    same(railNames, ["All providers", "Anthropic API", "OpenAI API", "Google API", "DeepSeek API", "Add provider"]) && same(await headings(), ["Anthropic API"]) && (await pressed("Anthropic API")) === "true" && (await pressed("All providers")) === "false",
    "a column of its providers' icons, All providers first, each named, + (Add provider) last; it opens on the picked model's provider (Opus's, Anthropic): its models alone, its icon on",
    { railNames, headings: await headings() },
  );
  // Its providers float beside it: a card of their own at its left, from just under its search, as tall as their icons
  // (their max, as far as its bottom).
  const float = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const [m, r, q] = [box(".model-menu"), box(".model-menu-rail"), box(".model-menu input[cmdk-input]")];
    const last = [...document.querySelectorAll(".model-menu-rail button")].at(-1).getBoundingClientRect();
    // Made taller than there's room for, it stops at the menu's bottom (and scrolls).
    const rail = document.querySelector(".model-menu-rail");
    const filler = rail.appendChild(document.createElement("div"));
    filler.style.height = "2000px";
    const capped = rail.getBoundingClientRect().bottom - m.bottom;
    filler.remove();
    return { gap: m.left - r.right, below: r.top - q.bottom, past: r.bottom - m.bottom, fits: r.bottom - last.bottom, capped };
  });
  check(
    float.gap >= 3 && float.gap <= 5 && float.below >= 0 && float.below <= 6 && float.past <= 0 && float.fits <= 6 && Math.abs(float.capped) <= 1,
    "its providers in a card floating at its left, from just under its search, as tall as their icons, at most to its bottom",
    float,
  );
  const titles = await menu.locator("[cmdk-group-heading]").evaluateAll((els) => els.map((el) => el.offsetWidth * el.offsetHeight));
  check(titles.length === 1 && titles.every((area) => area <= 1), "no provider's name shown over its models (only read out)", titles);
  const titled = await page.evaluate(() => [...document.querySelectorAll(".model-menu [title], .model-menu svg title")].length);
  check(titled === 0, "no native tooltips: nothing in it with a title, no logo with one of its own", titled);
  const sizeOf = () => menu.evaluate((el) => [el.offsetWidth, el.offsetHeight]);
  const opened = await sizeOf();
  const rowHeights = await menu.locator("[cmdk-item]").evaluateAll((els) => [...new Set(els.map((el) => el.offsetHeight))]);
  // Narrow, Effort's longest level still whole beside it.
  const effortCut = await effortRow.evaluate((el) => [...el.querySelectorAll(".label, .menu-value")].filter((x) => x.scrollWidth > x.clientWidth).length);
  check(opened[0] === 180 && opened[1] <= 280 && same(rowHeights, [24]) && effortCut === 0, "one size, narrow: 180 wide, 280 tall at most, its rows 24, Effort and its level whole", { opened, rowHeights, effortCut });
  await railButton("OpenAI API").click();
  await until(async () => same(await headings(), ["OpenAI API"]), 2000);
  check(same(await sizeOf(), opened), "filtered, the menu keeps its size", { opened, filtered: await sizeOf() });
  check(same(await headings(), ["OpenAI API"]) && (await pressed("OpenAI API")) === "true" && (await pressed("All providers")) === "false", "OpenAI's clicked: its models alone, its icon on", await headings());
  const firstOpenAI = await menu.locator("[cmdk-item] .label").first().innerText();
  check((await pillText()).startsWith(firstOpenAI), "First visit picks a model from the provider", await pillText());
  await menu.locator("[cmdk-item]", { hasText: "GPT-6.1 Sol" }).click();
  await railButton("Anthropic API").click();
  check((await pillText()).startsWith("Claude Opus 5.5"), "Anthropic restores its original model", await pillText());
  await railButton("OpenAI API").click();
  check((await pillText()).startsWith("GPT-6.1 Sol"), "OpenAI restores its selected model and leaves the menu open", await pillText());
  await shot("filtered");
  // Shut and opened again on the selected model.
  await closeMenu();
  await openMenu();
  check(
    same(await headings(), ["OpenAI API"]) && (await pressed("OpenAI API")) === "true" && same(await menu.locator("[cmdk-item][data-checked][aria-selected=true]").allInnerTexts(), ["GPT-6.1 Sol"]),
    "Reopening the menu highlights the selected OpenAI model, including for keyboard navigation",
    await headings(),
  );
  await railButton("OpenAI API").click();
  await sleep(300);
  check(same(await headings(), ["OpenAI API"]) && (await pressed("OpenAI API")) === "true", "clicked again, it stays on: no going back to every provider's by it (All providers does that)", await headings());
  await railButton("All providers").click();
  await until(async () => (await headings()).length === 4, 2000);
  check((await pillText()).startsWith("GPT-6.1 Sol"), "All providers preserves the selected model", await pillText());
  const separators = await menu.locator("[cmdk-separator]").count();
  check((await headings()).length === 4 && separators === 3 && (await pressed("All providers")) === "true" && same(await sizeOf(), opened), "All providers clicked: every provider's, a separator between each, the menu the same size", { headings: await headings(), separators });
  // Scrolled partway, they fade at their end, right down to the line under them (their room there their own: nothing blank
  // past a fade); at their top, under the search, a hard edge 4 under it, no fade; at rest, the first 4 under the search.
  const list = menu.locator(".command-list");
  const ends = () =>
    list.evaluate((el) => {
      const s = getComputedStyle(el);
      const at = (x) => x.getBoundingClientRect();
      const [search, line] = [el.closest(".model-menu").querySelector(".command-input"), el.closest(".model-menu").querySelector(".model-menu-main > .menu-separator")];
      return { start: s.getPropertyValue("--fade-start"), end: s.getPropertyValue("--fade-end"), toSearch: Math.round(at(el).top - at(search).bottom), toLine: Math.round(at(line).top - at(el).bottom), first: Math.round(at(el.querySelector("[cmdk-item]")).top - at(search).bottom) };
    });
  const rest = await ends();
  await list.evaluate((el) => (el.scrollTop = (el.scrollHeight - el.clientHeight) / 2));
  const middle = await until(async () => ((await ends()).end === "24px" ? ends() : null), 2000);
  await list.evaluate((el) => (el.scrollTop = 0));
  check(
    rest.start === "0px" && rest.first === 4 && !!middle && middle.start === "0px" && middle.end === "24px" && middle.toSearch === 4 && middle.toLine === 0,
    "its models scrolled partway fade at their end, right down to the line under them; at their top a hard edge, 4 under the search, no fade; at rest, the first 4 under the search",
    { rest, middle },
  );
  // A name cut short: hovered, said whole in a tooltip; a whole one, none.
  await railButton("DeepSeek API").click();
  const longRow = menu.locator("[cmdk-item]", { hasText: "DeepSeek V4 Extended" });
  const cut = await longRow.locator(".label").evaluate((el) => el.scrollWidth > el.clientWidth);
  await longRow.hover();
  const whole = page.locator(".tooltip", { hasText: "DeepSeek V4 Extended Thinking Preview" });
  await whole.waitFor({ timeout: 3000 }).catch(() => {});
  check(cut && (await whole.count()) === 1, "a name cut short, hovered: said whole in a tooltip", { cut, tooltips: await page.locator(".tooltip").allInnerTexts() });
  await menu.locator("[cmdk-item]").filter({ hasText: /^DeepSeek V4$/ }).hover();
  await sleep(1200);
  const tips = await page.locator(".tooltip").allInnerTexts();
  check(!tips.includes("DeepSeek V4"), "a whole name, hovered: no tooltip", tips);
  // Typed into, on DeepSeek's: its models alone searched, DeepSeek still on (no Claude among them: No models found); a
  // provider clicked then, its models searched for the same, as more's typed.
  const query = menu.locator("input[cmdk-input]");
  await query.fill("claude");
  await sleep(300);
  const onDeepSeek = { deepseek: await pressed("DeepSeek API"), all: await pressed("All providers"), items: await menu.locator("[cmdk-item]").count(), none: await menu.locator(".command-empty").count() };
  check(same(onDeepSeek, { deepseek: "true", all: "false", items: 0, none: 1 }), "typed into on DeepSeek's: its models alone searched, DeepSeek still on (no Claude there: No models found)", onDeepSeek);
  await railButton("Anthropic API").click();
  await sleep(300);
  check((await query.inputValue()) === "claude" && (await pressed("Anthropic API")) === "true" && same(await headings(), ["Anthropic API"]), "a provider clicked then: its models searched for the same", { query: await query.inputValue(), headings: await headings() });
  // Back in the search, its caret at the end (a Mac's End key doesn't take it there).
  await query.focus();
  await query.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await query.pressSequentially(" o");
  await sleep(300);
  check((await query.inputValue()) === "claude o" && (await pressed("Anthropic API")) === "true" && same(await headings(), ["Anthropic API"]), "a provider clicked then: its models alone, as more's typed", { query: await query.inputValue(), headings: await headings() });
  // All providers clicked last: what a chat's own box opens on too (below).
  await railButton("All providers").click();
  await closeMenu();
  // + last in its column: named by its tooltip (Add provider) at its left, as the others are; no menu of its own. Clicked,
  // the model menu shuts and Settings opens on Providers, their list open, its search focused, nothing lit (the user's call,
  // Dec 31: "it should just be this plus button and then a tooltip and then you click it").
  await openMenu();
  const plus = railButton("Add provider");
  await plus.hover();
  const tip = page.locator(".tooltip", { hasText: /^Add provider$/ });
  const tipped = await tip.waitFor({ timeout: 3000 }).then(() => true, () => false);
  const shown = tipped && (await page.evaluate(() => {
    const at = document.querySelector('.model-menu-rail button[aria-label="Add provider"]').getBoundingClientRect();
    const box = document.querySelector(".tooltip").getBoundingClientRect();
    return { left: box.right <= at.left, menus: document.querySelectorAll(".menu").length };
  }));
  await shot("add-provider");
  await plus.click();
  const toProviders = await until(async () => (await menu.count()) === 0 && (await page.locator('.page.settings .settings-nav-item[data-state="active"]').innerText().catch(() => null)) === "Providers", 3000);
  const ready = await until(() => page.evaluate(() => document.activeElement?.matches('.page.settings [data-section="providers"] .connect-list .command-input') && !document.querySelector("[data-linked]")), 3000);
  await shot("connect-provider-open");
  check(
    !!shown && shown.left && shown.menus === 1 && !!toProviders && !!ready,
    "+: its tooltip, Add provider, at its left, no menu of its own; clicked, the model menu shut and Settings open on Providers, their list open, its search focused, nothing lit",
    { shown, open: await menu.count(), active: await page.locator('.page.settings .settings-nav-item[data-state="active"]').innerText().catch(() => null), focused: await page.evaluate(() => document.activeElement?.className) },
  );
  // Escape steps back out of the list first, then shuts Settings.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator(".page.settings").waitFor({ state: "detached" });
  await page.fill(".new-chat [role=textbox]", "/options");
  await page.press(".new-chat [role=textbox]", "Enter");
  const first = await until(() => threads()[0]?.messages.at(1)?.text, 15000);
  check(first === JSON.stringify({ anthropic: { fallbacks: "default" } }), "none picked, nothing's sent but what each reply has: its provider's defaults apply", first);
  await page.locator(".composer [role=textbox]").waitFor();
  await openMenu();
  const chatBox = { headings: await headings(), all: await pressed("All providers"), newChat: await page.locator(".new-chat").count() };
  check(same(chatBox, { headings: ["Anthropic API", "OpenAI API", "Google API", "DeepSeek API"], all: "true", newChat: 0 }), "in the chat's own box too, it opens on the one clicked last: All providers, every one's", chatBox);
  await closeMenu();
  // Change the default on the board, then return to the existing chat, which still uses Opus.
  await page.locator(".sidebar-head-label").click();
  await page.locator(".new-chat").waitFor();
  await openMenu();
  await railButton("OpenAI API").click();
  await pill.filter({ hasText: "GPT-6.1 Sol" }).waitFor();
  await closeMenu();
  await page.locator(".kanban .task-row").click();
  await page.locator(".thread-composer").waitFor();
  await openMenu();
  const current = { provider: await pressed("Anthropic API"), headings: await headings(), checked: await menu.locator("[cmdk-item][data-checked]").allInnerTexts() };
  check(same(current, { provider: "true", headings: ["Anthropic API"], checked: ["Claude Opus 5.5"] }), "a chat opens on its own model and provider after OpenAI was picked on the board", current);
  check((await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort Medium", "Effort: its name and its level, its menu beside it", await effortRow.innerText());
  // Its level right after its name, its arrow right after that, 5 from it as a caret is, nothing at their right (Mathew's call,
  // Jan 1: "often the rightarrow is too far from text to its left in more options/effort").
  const effortGaps = await effortRow.evaluate((el) => {
    const [name, level, arrow] = [".label", ".menu-value", ".menu-sub-chevron"].map((q) => el.querySelector(q).getBoundingClientRect());
    return { level: Math.round(level.left - name.right), arrow: Math.round(arrow.left - level.right), after: Math.round(el.getBoundingClientRect().right - arrow.right) };
  });
  check(effortGaps.level === 8 && effortGaps.arrow === 5 && effortGaps.after > 20, "Effort: its level 8 after its name, its arrow 5 after that, the row's room past them", effortGaps);
  const opusLevels = await levels();
  check(same(opusLevels, ["Low", "Medium ✓", "High", "Extra", "Max"]), "its small menu: its five levels, low to max, on its default, Medium", opusLevels);
  check((await fastRow.count()) === 1 && (await fastRow.getAttribute("aria-checked")) === "false" && (await fastBolt()) === "none", "Fast: its bolt, not filled", await fastRow.count());
  const boltEnd = await fastRow.evaluate((el) => el.getBoundingClientRect().right - el.querySelector("svg").getBoundingClientRect().right);
  check(boltEnd >= 0 && boltEnd <= 10, "Fast's bolt at its row's right end", boltEnd);
  await shot("opus");

  // ---- Fast turned on: kept for the model, its bolt filled, in the pill too, the menu still open; sent as Anthropic's speed
  await fastRow.hover();
  await fastRow.click();
  await until(async () => (await pillBolt()) === "currentColor", 3000);
  check((await pillText()) === "Claude Opus 5.5 Medium" && (await pillBolt()) === "currentColor" && (await menu.isVisible()), "Fast on: a filled bolt in the pill after its effort, and the menu stays open", await pillText());
  check((await fastRow.getAttribute("aria-checked")) === "true" && (await fastBolt()) === "currentColor", "its bolt, filled");
  await until(() => readJson("chat-settings.json")?.fast, 3000);
  check(same(readJson("chat-settings.json")?.fast, { "claude-opus-5-5": true }), "kept for the model", readJson("chat-settings.json"));

  // ---- High picked in Effort's menu: said in the pill, kept, the menu still open
  await pickLevel("High");
  await until(async () => (await pillText()) === "Claude Opus 5.5 High", 3000);
  check((await pillText()) === "Claude Opus 5.5 High" && (await pillBolt()) === "currentColor" && (await menu.isVisible()), "High picked: the pill says it, its bolt still there, and the menu stays open", await pillText());
  const picked = await page.locator(".effort-menu .menu-item").evaluateAll((els) => els.filter((el) => el.getAttribute("aria-checked") === "true").map((el) => el.querySelector(".label").textContent));
  check(same(picked, ["High"]), "High checked", picked);
  await shot("opus-fast");
  await closeMenu();
  await until(() => readJson("chat-settings.json")?.efforts?.["claude-opus-5-5"], 3000);
  check(same(readJson("chat-settings.json")?.efforts, { "claude-opus-5-5": "high" }), "the effort kept for the model", readJson("chat-settings.json")?.efforts);
  const opus = await said("/options");
  check(opus === JSON.stringify({ anthropic: { effort: "high", speed: "fast", fallbacks: "default" } }), "each reply asks for both: Anthropic's effort and fast speed", opus);

  // ---- a model picked: the menu stays open; one with levels and no fast mode: Effort alone
  check(await pickModel("Claude Haiku 5.5"), "a model picked, the menu stays open");
  check((await pillText()) === "Claude Haiku 5.5 Medium" && (await pillBolt()) === null, "Haiku: its own effort in the pill, no bolt", await pillText());
  await openMenu();
  const disabled = (row) => row.evaluate((el) => el.hasAttribute("data-disabled"));
  check(!(await disabled(effortRow)) && (await disabled(fastRow)), "Haiku has no fast mode: its Effort, and Fast there but disabled", { effort: await disabled(effortRow), fast: await disabled(fastRow) });
  await closeMenu();

  // ---- OpenAI's fast mode, its service tier; its effort not picked, none sent
  await pickModel("GPT-6 Astra");
  await openMenu();
  await fastRow.click();
  await until(async () => (await pillBolt()) === "currentColor", 3000);
  check((await pillText()) === "GPT-6 Astra Medium", "GPT-6 Astra: its effort, its default, then the bolt", await pillText());
  await closeMenu();
  const astra = await said("/options");
  // And with each reply, its chat as its prompt cache key: OpenAI sends a chat's calls where its earlier ones went, which have its start cached.
  check(astra === JSON.stringify({ openai: { serviceTier: "priority", promptCacheKey: threads()[0]?.id } }), "GPT-6 Astra, fast: OpenAI's priority service tier, and the chat as its prompt cache key", astra);

  // ---- an OpenAI-compatible API's fast mode: what the catalog says, in its body
  await pickModel("DeepSeek V4");
  await openMenu();
  await fastRow.click();
  await until(async () => (await pillBolt()) === "currentColor", 3000);
  check((await pillText()) === "DeepSeek V4 Medium", "DeepSeek V4: its effort, then the bolt", await pillText());
  await closeMenu();
  const deepseek = await said("/options");
  check(deepseek === JSON.stringify({ deepseek: { service_tier: "priority" } }), "DeepSeek V4, fast: its service tier as the catalog says it's sent", deepseek);

  // ---- a model the catalog says doesn't reason: no effort, whatever levels it lists
  await pickModel("DeepSeek Lite");
  check((await pillText()) === "DeepSeek Lite", "a model that doesn't reason: its name alone", await pillText());
  await openMenu();
  const visiblePick = await list.evaluate((el) => {
    const row = el.querySelector("[cmdk-item][data-checked]");
    const box = el.getBoundingClientRect();
    const picked = row?.getBoundingClientRect();
    return picked && picked.top >= box.top && picked.bottom <= box.bottom && row.innerText;
  });
  check(visiblePick === "DeepSeek Lite", "All providers opens with the selected model in view even near the end of the list", visiblePick);
  check(
    (await disabled(effortRow)) && (await disabled(fastRow)) && (await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort",
    "a model that doesn't reason, with no fast mode: Effort (no level) and Fast, both disabled",
    await menu.innerText(),
  );
  await closeMenu();

  // ---- Google's: levels but no default known: Default, none checked, none sent; picked, the AI SDK's reasoning
  await pickModel("Gemini 4 Pro");
  check((await pillText()) === "Gemini 4 Pro", "levels with no default known: the pill its name alone", await pillText());
  await openMenu();
  // Its longest level, whole in the narrow menu.
  const defaultCut = await effortRow.evaluate((el) => [...el.querySelectorAll(".label, .menu-value")].filter((x) => x.scrollWidth > x.clientWidth).length);
  check((await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort Default" && defaultCut === 0 && (await disabled(fastRow)), "Effort Default (whole), Fast disabled", { text: await effortRow.innerText(), defaultCut });
  const geminiLevels = await levels();
  check(same(geminiLevels, ["Low", "High"]), "its two levels, none checked or recommended", geminiLevels);
  await shot("default");
  await closeMenu();
  const unpicked = await said("/reasoning");
  check(unpicked === "null", "none picked: none sent", unpicked);
  await openMenu();
  await pickLevel("High");
  await until(async () => (await pillText()) === "Gemini 4 Pro High", 3000);
  check((await effortRow.innerText()).replace(/\s+/g, " ").trim() === "Effort High" && (await pillText()) === "Gemini 4 Pro High", "High picked: Effort High, and the pill says it", await pillText());
  await closeMenu();
  const gemini = [await said("/reasoning"), await said("/options")];
  check(same(gemini, ['"high"', "{}"]), "sent as the AI SDK's reasoning, which Google's package sends as its own", gemini);

  // ---- with the column beside the chat open (not the browser), Effort's levels open at the menu's right, over that column,
  // not over the chat: menus stay in the chat's pane only while the browser's beside it. The chat's column starts hidden, as
  // every chat's does: its button opens it, on a new tab.
  const startedHidden = (await page.locator(".side").count()) === 0;
  await page.click('button[aria-label="Side panel"]');
  await page.locator(".side").waitFor({ timeout: 5000 });
  const column = await page.locator(".side-tabs").evaluateAll((bars) => bars.map((bar) => [...bar.querySelectorAll(".side-tab")].map((t) => t.innerText.trim())));
  check(startedHidden && same(column, [["New tab"]]), "the chat's column starts hidden, as every chat's; its button opens it on a new tab", { startedHidden, column });
  await openMenu();
  await levels();
  const placed = await page.evaluate(() => {
    const round = (r) => ({ left: Math.round(r.left), right: Math.round(r.right) });
    return { menu: round(document.querySelector(".model-menu").getBoundingClientRect()), levels: round(document.querySelector(".effort-menu").getBoundingClientRect()), pane: round(document.querySelector(".main-pane").getBoundingClientRect()) };
  });
  check(placed.levels.left >= placed.menu.right - 8 && placed.levels.right > placed.pane.right, "Effort's levels at the menu's right, past the chat's pane, over the column beside it", placed);
  await shot("levels-right");
  // Back up from Effort to the model list without ever entering the levels.
  const modelsBox = await menu.locator(".model-menu-models").boundingBox();
  await page.mouse.move(modelsBox.x + modelsBox.width / 2, modelsBox.y + modelsBox.height / 2, { steps: 8 });
  const levelsClosed = await until(async () => (await page.locator(".effort-menu").count()) === 0, 2000);
  check(levelsClosed && (await menu.isVisible()), "leaving Effort for the model list closes only the levels");
  await closeMenu();
  for (const from of ["left", "right"]) {
    const got = await reachLevels(from);
    check(got.open === 1 && same(got.lit, [got.first]), `Effort reached from the models at its ${from}, its levels at its right: they stay open all the way to their first, which lights`, got);
  }

  // ---- only a model with a fast mode can have it turned on
  const refused = await page.evaluate(() => window.api.setFast("claude-haiku-5-5", true).then(() => "set", (e) => String(e?.message ?? e)));
  check(refused.includes("This model has no fast mode."), "turning on a fast mode a model hasn't is refused", refused);
  const settings = await page.evaluate(() => window.api.getAiSettings());
  check(
    same(settings.fast, { "claude-opus-5-5": true, "gpt-6-astra": true, "deepseek/deepseek-v4": true }) &&
      same(
        settings.models.filter((m) => m.fast).map((m) => m.id),
        ["claude-opus-5-5", "gpt-6-astra", "deepseek/deepseek-v4"],
      ),
    "the settings say which models have a fast mode, and which have it on",
    { fast: settings.fast, models: settings.models.filter((m) => m.fast).map((m) => m.id) },
  );

  // The last DeepSeek choice was made in All providers. Switching providers should restore that model too.
  await openMenu();
  await railButton("DeepSeek API").click();
  check((await pillText()) === "DeepSeek Lite", "Provider remembers selections made from All providers", await pillText());
  await closeMenu();
  await app.close();
  const again = await launch();
  const againPill = again.page.locator('.composer button[aria-label="Model"]');
  const againMenu = again.page.locator(".model-menu");
  await againPill.click();
  await againMenu.waitFor();
  const restarted = {
    model: (await againPill.innerText()).trim(),
    headings: await againMenu.locator("[cmdk-group-heading]").allInnerTexts(),
    on: await againMenu.locator('.model-menu-rail button[aria-pressed="true"]').evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))),
  };
  check(
    same(restarted.headings, ["DeepSeek API"]) && same(restarted.on, ["DeepSeek API"]),
    "After restarting, the menu opens on the active model's provider",
    restarted,
  );
  await againMenu.locator('.model-menu-rail button[aria-label="Anthropic API"]').click();
  await againMenu.locator('.model-menu-rail button[aria-label="DeepSeek API"]').click();
  check((await againPill.innerText()).trim() === "DeepSeek Lite", "DeepSeek remembers its model across restarts", await againPill.innerText());
  await againMenu.locator('.model-menu-rail button[aria-label="All providers"]').click();
  await again.app.close();

  // ---- one provider (Anthropic's key alone): no All providers, as it'd list the same; that one's on instead, though All
  // providers was clicked last, and nothing else in the menu changed, as with two on that one's. With a second, All providers
  // back, on, as it was clicked last (kept).
  /**
   * The menu, read once it's still (Radix sizes it a moment after it's there) and as `want` has it: its column (each
   * button's name, and whether it's on), its models' groups and names, its size, and where its rows, its column and the
   * column's first button are, from its top left.
   */
  const still = (at, want = () => true) => {
    let last = null;
    return until(async () => {
      const now = await at.evaluate((el) => {
        const m = el.getBoundingClientRect();
        const place = (x) => {
          const r = x.getBoundingClientRect();
          return [r.left - m.left, r.top - m.top, r.width, r.height].map(Math.round);
        };
        const rail = el.querySelector(".model-menu-rail");
        return {
          column: [...rail.querySelectorAll("button")].map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")]),
          groups: [...el.querySelectorAll(".model-menu-models [role=group][aria-label]")].map((g) => g.getAttribute("aria-label")),
          models: [...el.querySelectorAll("[role=menuitemradio]")].map((r) => r.textContent),
          size: [el.offsetWidth, el.offsetHeight],
          rows: [...el.querySelectorAll(".menu-item")].map(place),
          rail: place(rail).slice(0, 2),
          first: place(rail.querySelector("button")),
        };
      });
      const settled = same(now, last) && want(now);
      last = now;
      return settled && now;
    }, 3000);
  };
  // As if the others had never been there: lost, they'd stay, disabled (e2e/providers.js).
  fs.rmSync(path.join(DATA, "known-providers.json"));
  const one = await launch({ ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY });
  await one.page.locator('.composer button[aria-label="Model"]').click();
  const alone = await still(one.page.locator(".model-menu"));
  check(
    same(alone.column, [["Anthropic API", "true"], ["Add provider", null]]) && same(alone.groups, ["Anthropic API"]) && same(alone.models, ["Claude Opus 5.5", "Claude Fable 5.1", "Claude Sonnet 5.5", "Claude Haiku 5.5"]),
    "one provider: no All providers (it'd list the same); its icon on, though All providers was clicked last, its models",
    alone,
  );
  await shot("one-provider", one);
  await one.app.close();
  const two = await launch({ ANTHROPIC_API_KEY: KEYS.ANTHROPIC_API_KEY, OPENAI_API_KEY: KEYS.OPENAI_API_KEY });
  const twoMenu = two.page.locator(".model-menu");
  await two.page.locator('.composer button[aria-label="Model"]').click();
  const both = await still(twoMenu);
  check(
    same(both.column, [["All providers", "true"], ["Anthropic API", "false"], ["OpenAI API", "false"], ["Add provider", null]]) && same(both.groups, ["Anthropic API", "OpenAI API"]),
    "a second provider: All providers back first, on, as it was clicked last (kept): every one's",
    both,
  );
  await twoMenu.locator('.model-menu-rail button[aria-label="Anthropic API"]').click();
  const anthropic = await still(twoMenu, (now) => same(now.groups, ["Anthropic API"]));
  const { column: _withOne, ...withOne } = alone;
  const { column: _withTwo, ...withTwo } = anthropic || {};
  check(
    same(withOne, withTwo),
    "nothing else in the menu changes with one provider: as with two on that one's, its size, models and rows, its column's top and first button where they are",
    { alone, anthropic },
  );
  // With fewer models the menu uses radio items instead of the search list.
  await twoMenu.getByRole("menuitemradio", { name: "Claude Sonnet 5.5" }).click();
  await twoMenu.locator('.model-menu-rail button[aria-label="OpenAI API"]').click();
  await twoMenu.locator('.model-menu-rail button[aria-label="Anthropic API"]').click();
  const restored = await twoMenu.getByRole("menuitemradio", { checked: true }).innerText();
  check(restored.trim() === "Claude Sonnet 5.5", "The shorter model list remembers choices too", restored);
  await two.app.close();

  check(logs.length === 0, "no errors or warnings in the page", logs);
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
