// The green button over a task's input box (docs/design.md, Ship button; main/ship.ts): its mode before one's picked (Create
// PR for someone whose GitHub has a pull request of theirs, else Push), its menu (the five ways; beside them the card of the
// one pointed at, its diagram and its switches, each switch changing its part of the diagram once it's clicked, Reset to
// default once one isn't its first, nothing dimmed), and its steps: Review a round of its reviewers (by itself once the
// task's agents are done, or clicked), what fails sent back to its swarm (to fix, Fix failures on: then another round once
// it's fixed), then its push or merge asked once everything passes (or anyway), stopping with who failed it when it can't
// go on, and going on once its work moves on; Skip. The mock agent does nothing it's asked, so this check does it by hand: a commit, a push,
// the pull request merged. A fake gh answers from files here; nothing reaches GitHub. Driven through the built app, hidden,
// with --mock-ai.
// Usage: node e2e/ship.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { TMP } = require("./lib/scratch");
const WORK = path.join(TMP, "ship");
const DATA = path.join(WORK, "data");
const FRESH = path.join(WORK, "fresh-data");
const BIN = path.join(WORK, "bin");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");
const ORIGIN = path.join(WORK, "origin.git");
const TASK = path.join(HOME, ".void", "worktrees", "demo", "feature");
const GH = { log: path.join(WORK, "gh.log"), prs: path.join(WORK, "gh-prs.json"), checks: path.join(WORK, "gh-checks.json"), count: path.join(WORK, "gh-count.txt") };
const CHAT = "aaaaaaaa-0000-4000-8000-000000000001";
const TITLE = "Write the notes";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 800)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), FRESH, BIN, HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
const env = { ...process.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env }).toString().trim();
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
git(REPO, "init", "-qb", "main");
git(REPO, "add", ".");
git(REPO, "commit", "-qm", "init");
// Its origin, a bare repository here: pushes go to it, and its branches are origin's.
git(WORK, "init", "-q", "--bare", ORIGIN);
git(REPO, "remote", "add", "origin", ORIGIN);
git(REPO, "push", "-q", "origin", "main");
git(REPO, "worktree", "add", "-qb", "feature", TASK);
/** A commit in the task's worktree writing `text` to `file`: its sha. */
const commit = (file, text, subject) => {
  fs.writeFileSync(path.join(TASK, file), text);
  git(TASK, "add", ".");
  git(TASK, "commit", "-qm", subject);
  return git(TASK, "rev-parse", "HEAD");
};
const push = () => git(TASK, "push", "-q", "origin", "feature");
const first = commit("notes.md", "Ready to read\n", "Add the notes");
// A fake gh: its login, how many pull requests it's opened (GH.count), the repository's (GH.prs) and their checks (GH.checks).
fs.writeFileSync(
  path.join(BIN, "gh"),
  `#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
const read = (file, empty) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return empty; } };
fs.appendFileSync(${JSON.stringify(GH.log)}, JSON.stringify(args) + "\\n");
const after = (flag) => args[args.indexOf(flag) + 1];
if (args[0] === "config" && args[1] === "get") process.stdout.write("octo\\n");
else if (args[0] === "auth" && args[1] === "token") process.stdout.write("gho_fake\\n");
else if (args[0] === "api" && args.includes("search/issues")) process.stdout.write(fs.readFileSync(${JSON.stringify(GH.count)}, "utf8"));
else if (args[0] === "pr" && args[1] === "list") {
  const all = read(${JSON.stringify(GH.prs)}, []);
  process.stdout.write(JSON.stringify(args.includes("--head") ? all.filter((pr) => pr.headRefName === after("--head")) : all));
} else if (args[0] === "pr" && args[1] === "view" && args.includes("statusCheckRollup")) process.stdout.write(JSON.stringify({ statusCheckRollup: read(${JSON.stringify(GH.checks)}, []) }));
else {
  process.stderr.write("unknown command: " + args.join(" ") + "\\n");
  process.exit(1);
}
`,
  { mode: 0o755 },
);
const ghCalls = () => (fs.existsSync(GH.log) ? fs.readFileSync(GH.log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const pr = (state) => [{ number: 7, title: TITLE, url: "https://github.com/acme/demo/pull/7", state, isDraft: false, author: { login: "octo" }, headRefName: "feature", createdAt: new Date().toISOString(), isCrossRepository: false }];
const checksSay = (conclusion) => fs.writeFileSync(GH.checks, JSON.stringify([{ name: "build", status: "COMPLETED", conclusion }]));

const key = JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
for (const dir of [DATA, FRESH]) fs.writeFileSync(path.join(dir, "api-keys.json"), key);
// Data used before (not a first run's Welcome), the first launch's too: no reviewers there, nor chats.
for (const dir of [DATA, FRESH]) fs.writeFileSync(path.join(dir, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: REPO }]));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ mode: "legacy" }));
// One reviewer here (the mock fails a commit whose changes say "do not ship").
fs.writeFileSync(path.join(DATA, "repo-reviewers.json"), JSON.stringify([{ id: "r-quality", projectId: "p-demo", name: "Code quality", instructions: "# Instructions\n\nFail what's not ready.", runs: { kind: "local" } }]));
const at = Date.now() - 30 * 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({
    id: CHAT,
    projectId: "p-demo",
    worktreePath: TASK,
    worktreeLabel: "feature",
    title: TITLE,
    createdAt: at,
    updatedAt: at,
    readAt: at,
    finishedAt: at,
    seenAt: at,
    mode: "legacy",
    messages: [{ id: "m-1", role: "user", text: `[text 1] ${TITLE}`, createdAt: at }, { id: "r-1", role: "assistant", text: "Done.", createdAt: at + 1 }],
  }),
);
// A task not started (Backlog's): no worktree till it's first written to.
const LATER = "aaaaaaaa-0000-4000-8000-00000000000b";
fs.writeFileSync(
  path.join(DATA, "threads", `${LATER}.json`),
  JSON.stringify({ id: LATER, projectId: "p-demo", worktreePath: null, worktreeLabel: null, title: "Sketch the plan", createdAt: at, updatedAt: at, readAt: at, seenAt: at, mode: "legacy", unassigned: true, todo: true, messages: [] }),
);
const readJson = (file, empty) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : empty);
const chat = () => readJson(path.join(DATA, "threads", `${CHAT}.json`), null);
/** What the run's asked its agent, in order: each user message after the first, its words and its files' names. */
const asks = () => (chat()?.messages ?? []).filter((m) => m.role === "user").slice(1).map((m) => ({ text: m.text.replace(/^\[text \d+\] /, ""), files: (m.parts ?? []).filter((p) => p.type === "file").map((p) => p.filename) }));
const marksOf = () => readJson(path.join(DATA, "ship.json"), {}).marks?.[TASK] ?? null;
const headOf = () => git(TASK, "rev-parse", "HEAD");
const verdicts = (sha) => readJson(path.join(DATA, "review-runs.json"), []).filter((r) => r.commit.sha === sha).map((r) => r.review.state);

const launch = async (data) => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai"], env: { ...env, PATH: `${BIN}:${process.env.PATH}`, VOID_DATA_DIR: data, VOID_SHIP_EVERY: "400" } });
  const page = await app.firstWindow();
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1400, 860));
  await page.waitForSelector(".sidebar");
  return { app, page };
};
/** Says `text` in the task's chat, as the user types it: its reply comes, and once it's ended, it's new work. */
const say = async (page, text) => {
  await page.fill(".thread-composer textarea", text);
  await page.press(".thread-composer textarea", "Enter");
};
const until = async (fn, ms = 30000) => {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await sleep(100);
  }
  return got;
};

(async () => {
  // ---- before a mode's picked, GitHub's history says which: none of theirs, Push
  fs.writeFileSync(GH.count, "0");
  {
    const { app, page } = await launch(FRESH);
    await until(() => ghCalls().some((args) => args[0] === "api"), 10000);
    await sleep(1000);
    const ship = await page.evaluate(async () => (await window.api.getState()).ship);
    const asked = ghCalls().find((args) => args[0] === "api");
    check(ship.mode === "push" && ship.picked === false, "nothing picked, and no pull request of theirs on GitHub: Push", ship);
    check(!!asked && asked.includes("q=is:pr author:octo"), "GitHub's asked whether their account has opened one (its gh's login)", asked);
    await app.close();
  }

  // ---- one of theirs: Create PR, till one's picked
  fs.writeFileSync(GH.count, "3");
  const { app, page } = await launch(DATA);
  const logs = [];
  page.on("console", (m) => (m.type() === "error" || m.type() === "warning") && logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  const state = () => page.evaluate(() => window.api.getState());
  const suggested = await until(async () => {
    const { ship } = await state();
    return ship.mode === "pr" && !ship.picked && ship;
  }, 10000);
  check(!!suggested, "a pull request of theirs on GitHub: Create PR, not picked yet", suggested);

  // ---- a task not started (Backlog's): nothing to ship, the button there all the same, the mode's tag on its box
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator('.kanban .task-row[data-title="Sketch the plan"]').click();
  await page.locator(".thread-composer textarea").first().waitFor();
  const later = await until(() => page.evaluate(() => ((b) => b && { words: b.querySelector(".ship-button-main").textContent, attached: b.hasAttribute("data-attached") })(document.querySelector(".composer-suggestion .ship-button"))), 5000);
  check(later?.words === "Manual" && later.attached, "a task not started (Backlog's): the button on its box all the same, the mode's tag (Manual)", later);

  // ---- the task: over its input box, Create PR
  await page.locator(".tree .row-main", { hasText: "demo" }).click();
  await page.locator(`.kanban .task-row[data-title="${TITLE}"]`).click();
  const button = page.locator(".composer-suggestion .ship-button");
  const main = button.locator(".ship-button-main");
  await button.waitFor({ timeout: 15000 });
  check((await main.textContent()) === "Create PR", "the task's button over its input box: Create PR", await main.textContent());
  const tipOf = async (locator) => {
    // Off it first: a pointer already on it (a click just there) moving nowhere opens no tooltip.
    await page.mouse.move(5, 5);
    await locator.hover();
    const tip = await page.getByRole("tooltip").textContent({ timeout: 3000 }).catch(() => null);
    await page.mouse.move(5, 5);
    return tip;
  };

  // ---- its menu: Auto-push pointed at, its card (Build, Review, Push; "pass", "fail" by the loop; Settings opened: Fix failures on, Push anyway off); a
  // switch pointed at shows its one part as a click would make it, faded, and nothing else: Fix failures, the loop; Push
  // anyway, the last arrow's words ("still fails"); clicked, it's so, nothing faded
  await button.locator(".ship-button-more").click();
  const menu = page.locator(".ship-menu");
  await menu.waitFor();
  // Opened on the picked mode's kind (the pull request's): its toggle there, its three, the picked one checked; ← shows Push's
  // three (keys 1 to 3, none checked: the one picked is the pull request's), → the pull request's again
  const listed = () =>
    menu.evaluate((m) => ({
      kind: m.querySelector('.ship-kinds [data-state="on"]')?.getAttribute("aria-label") ?? null,
      rows: [...m.querySelectorAll(".ship-list .menu-item")].map((i) => [i.querySelector(".label").textContent, i.querySelector(".ship-check") ? "checked" : (i.querySelector(".menu-key")?.textContent ?? "")]),
    }));
  // Where the menu, its list and its card are (left, top, width, height): switching kinds moves none of them.
  const where = () => menu.evaluate((m) => [m, m.querySelector(".ship-list"), m.querySelector(".ship-card")].map((e) => ((r) => [r.left, r.top, r.width, r.height].map(Math.round).join(" "))(e.getBoundingClientRect())));
  const opensOn = await listed();
  const kindWords = await menu.locator(".ship-kinds .segmented-item").evaluateAll((items) => items.map((i) => i.textContent));
  const placeAt = await where();
  await page.keyboard.press("ArrowLeft");
  const pushKind = await until(async () => ((l) => l.kind === "Push" && l)(await listed()), 3000);
  const placePush = await where();
  await page.keyboard.press("ArrowRight");
  const prKind = await until(async () => ((l) => l.kind === "Pull Request" && l)(await listed()), 3000);
  check(
    same(opensOn, { kind: "Pull Request", rows: [["Manual", "checked"], ["Auto-PR", "2"], ["Auto-merge", "3"]] }) &&
      same(pushKind, { kind: "Push", rows: [["Manual", "1"], ["Auto-review", "2"], ["Auto-push", "3"]] }) &&
      same(prKind, opensOn),
    "its menu opens on the picked mode's kind: the pull request's three, its Manual checked; ← Push's three (Manual, Auto-review, Auto-push; keys 1 to 3), → the pull request's again",
    { opensOn, pushKind, prKind },
  );
  const placeBack = await where();
  check(
    same(kindWords, ["Push", "Pull Request"]) && same(placePush, placeAt) && same(placeBack, placeAt),
    "its toggle says Push and Pull Request (each with its icon); switching kinds moves nothing: the menu, its list and its card stay where they were",
    { kindWords, placeAt, placePush, placeBack },
  );
  // Its three one under another, nothing between them
  const between = await menu.evaluate((m) => ((rows) => rows.slice(1).map((r, i) => Math.round(r.getBoundingClientRect().top - rows[i].getBoundingClientRect().bottom)))([...m.querySelectorAll(".ship-list .menu-item")]));
  check(same(between, [0, 0]), "its three modes one under another, nothing between them", between);
  // Settings' words level with the last mode's description beside them (the same size and shade)
  // The list as tall as the diagram's part of the card: its foot on the card's Settings line (its own bottom line level with
  // that one), its toggle level with the diagram's first box; Settings below it
  // (Once the diagram's boxes have slid back from the kind switched to and fro.)
  await until(() => menu.evaluate((m) => m.getAnimations({ subtree: true }).length === 0), 3000);
  const level = await menu.evaluate((m) => {
    const box = (q) => m.querySelector(q).getBoundingClientRect();
    const [list, more, kinds, first] = [box(".ship-list"), box(".ship-more"), box(".ship-kinds"), box(".ship-box:not(.off)")];
    return { foot: Math.round((list.bottom - (more.top + 1)) * 10) / 10, top: Math.round((kinds.top - first.top) * 10) / 10 };
  });
  check(Math.abs(level.foot) < 0.6 && Math.abs(level.top) < 0.6, "its list as tall as the diagram's part of the card: its foot on Settings' line, its toggle level with the diagram's first box", level);
  // Create PR's (a mode you click, with no settings): Settings there all the same, never off or dimmed
  const settingsOff = await menu.locator(".ship-more-toggle").evaluate((t) => ({ disabled: t.disabled, opacity: getComputedStyle(t).opacity, color: getComputedStyle(t).color, cursor: getComputedStyle(t).cursor }));
  const card = () =>
    menu.evaluate((m) => ({
      boxes: [...m.querySelectorAll(".ship-box:not(.off)")].map((b) => b.textContent),
      words: [...m.querySelectorAll(".ship-words:not(.off)")].map((w) => w.textContent),
      arrows: [...m.querySelectorAll(".ship-diagram g")].filter((g) => !g.classList.contains("off")).length,
      faded: [...m.querySelectorAll(".ship-diagram .ghost")].map((g) => `${g.dataset.part}${g.textContent ? ` ${g.textContent}` : ""}`),
      switches: [...m.querySelectorAll(".ship-setting[data-shown]")].map((s) => [s.querySelector(".label").textContent, s.querySelector(".switch")?.getAttribute("aria-checked") ?? s.querySelector(".ship-loops-value")?.textContent ?? null]),
    }));
  await menu.locator('.ship-kinds [aria-label="Push"]').click();
  await menu.locator(".menu-item", { hasText: "Auto-push" }).hover();
  await until(async () => (await card()).boxes.length === 3, 3000);
  // Settings open at first (each time the menu opens): Fix failures off, so no loop and no Max loops; Push anyway off
  const settingsOpen = await menu.locator(".ship-more-toggle").getAttribute("data-state");
  await until(async () => (await card()).switches.length === 2, 3000);
  // One background in the list, on the mode the card shows, the pointer gone on to the card; a check for the one picked
  const looks = await menu.evaluate((m) =>
    [...m.querySelectorAll(".ship-list .menu-item")].map((i) => ({ name: i.querySelector(".label").textContent, filled: getComputedStyle(i).backgroundColor !== "rgba(0, 0, 0, 0)", check: !!i.querySelector("svg.lucide-check") })),
  );
  check(
    same(looks.filter((l) => l.filled).map((l) => l.name), ["Auto-push"]) && same(looks.filter((l) => l.check).map((l) => l.name), []),
    "one background in the list, on the mode the card shows (Auto-push), kept with the pointer on its card; no check in Push's three (the one picked is the pull request's)",
    looks,
  );
  const autoPush = await card();
  const settingsOn = await menu.locator(".ship-more-toggle").evaluate((t) => ({ disabled: t.disabled, color: getComputedStyle(t).color }));
  // Pointed at, a switch changes nothing in the diagram (a click does); no Reset to default while every setting's its first
  await menu.locator(".ship-setting", { hasText: "Fix failures" }).hover();
  await sleep(300);
  const fixPointed = await card();
  await menu.locator(".ship-setting", { hasText: "Push anyway" }).hover();
  await sleep(300);
  const anywayPointed = await card();
  const resetFirst = await menu.locator(".ship-reset").count();
  const settingSwitch = (name) => menu.locator(".ship-setting", { hasText: name }).locator(".switch");
  await settingSwitch("Push anyway").click();
  const anyway = { ...(await until(async () => ((c) => c.words[0] === "still fails" && c)(await card()), 3000)), kept: await until(() => readJson(path.join(DATA, "ship.json"), {}).settings?.["auto-push"], 3000), reset: await menu.locator(".ship-reset").count() };
  // Reset to default: Push anyway off again, the button gone
  await menu.locator(".ship-reset").click();
  const reset = await until(async () => (await menu.locator(".ship-reset").count()) === 0 && readJson(path.join(DATA, "ship.json"), {}).settings?.["auto-push"]?.anyway === false && card(), 3000);
  // Fix failures on: the loop, on the diagram's left (out of Review's bottom, back up into Build's left side), "fail" at its
  // left; Max loops right under Fix failures, its row lit as a switch's, the pointing hand over its − and +
  await settingSwitch("Fix failures").click();
  await until(async () => (await card()).arrows === 3, 3000);
  const fixed = { ...(await card()), left: await menu.evaluate((m) => {
    const loop = m.querySelector('.ship-diagram g[data-part="loop"]:not(.off) path').getBoundingClientRect();
    const box = m.querySelector(".ship-box:not(.off)").getBoundingClientRect();
    const fail = m.querySelector('.ship-words[data-at="loop"]:not(.off)').getBoundingClientRect();
    return loop.left < box.left && loop.right <= box.left + box.width / 2 + 2 && fail.right <= loop.left;
  }) };
  await menu.locator(".ship-loops").hover();
  const loopsRow = await menu.locator(".ship-loops").evaluate((r) => ({ lit: getComputedStyle(r).backgroundColor !== "rgba(0, 0, 0, 0)", hand: getComputedStyle(r.querySelector(".icon-button")).cursor }));
  // Max loops: + makes it 4, kept, its row's reset there; reset, 3 again
  const loopsKept = () => readJson(path.join(DATA, "ship.json"), {}).settings?.["auto-push"]?.loops;
  await menu.locator('.ship-loops button[aria-label="More loops"]').click();
  const loops = { more: await until(() => loopsKept() === 4, 3000), reset: await menu.locator(".ship-loops .ship-reset").count() };
  await menu.locator(".ship-loops .ship-reset").click();
  loops.back = await until(() => loopsKept() === 3, 3000);
  // Fix failures off again: no loop, so no Max loops (kept for when it's back)
  await settingSwitch("Fix failures").click();
  await until(async () => (await card()).arrows === 2, 3000);
  const unfixed = await card();
  const base = { boxes: ["Build", "Review", "Push"], words: ["pass"], arrows: 2, faded: [], switches: [["Fix failures", "false"], ["Push anyway", "false"]] };
  check(settingsOpen === "open" && same(autoPush, base), "Auto-push pointed at: its card, Build, Review, Push down, pass before Push; Settings open at first, Fix failures off (no loop, no Max loops), Push anyway off", { settingsOpen, autoPush });
  check(
    !settingsOff.disabled && settingsOff.opacity === "1" && settingsOff.cursor !== "not-allowed" && !settingsOn.disabled && settingsOn.color === settingsOff.color,
    "Settings under a mode you click: as Auto-push's, never off or dimmed, no not-allowed cursor",
    { settingsOff, settingsOn },
  );
  check(same(fixPointed, base) && same(anywayPointed, base) && resetFirst === 0, "a switch pointed at: nothing in the diagram changes (only a click changes it); no Reset to default while every setting's its first", { fixPointed, anywayPointed, resetFirst });
  check(anyway.words[0] === "still fails" && anyway.kept?.anyway === true && anyway.reset === 1, "Push anyway clicked: still fails on its arrow; kept; Reset to default there", anyway);
  check(!!reset && reset.words[0] === "pass", "Reset to default clicked: Push anyway off again (pass), the button gone", reset);
  check(
    fixed.arrows === 3 && same(fixed.words, ["pass", "fail"]) && same(fixed.switches, [["Fix failures", "true"], ["Max loops", "3"], ["Push anyway", "false"]]) && fixed.left && loopsRow.lit && loopsRow.hand === "pointer",
    "Fix failures on: the loop on the diagram's left, fail at its left; Max loops right under it, lit as a switch's row, the pointing hand over its − and +",
    { fixed, loopsRow },
  );
  check(!!loops.more && loops.reset === 1 && !!loops.back && same(unfixed, base), "Max loops: + makes it 4, kept, its row's reset there; reset, 3 again; Fix failures off again: no loop, no Max loops", { loops, unfixed });

  // ---- 3 pressed (Push's three shown): Auto-push picked: it drops onto the input box as its tag, its shooting stars once
  const lookBefore = await button.evaluate((b) => b.dataset.look ?? null);
  await page.keyboard.press("3");
  await until(async () => (await main.textContent()) === "Auto-push", 3000);
  // Picked, the menu shuts.
  await menu.waitFor({ state: "detached" });
  // Auto-push picked: it drops onto the input box as its quiet tag (the box's own color), and three shooting stars cross it,
  // once; then still, sat on the box
  const sky = await button.evaluate((b) => ({ attached: b.hasAttribute("data-attached"), morph: b.dataset.morph ?? null, meteors: b.querySelectorAll(".ship-meteor").length, stars: b.querySelectorAll(".ship-star, .ship-sky").length }));
  // While it moves, only places and opacities, its size, words, corners, colors and shadow easing to the tag's (the
  // compositor's, but for those small repaints: the page's own work never stalls it)
  const moving = await button.evaluate((b) => b.getAnimations({ subtree: true }).flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key)))));
  const stillAfter = await until(async () => button.evaluate((b) => !b.hasAttribute("data-morph") && !b.querySelector(".ship-starfall") && b.getAnimations({ subtree: true }).length === 0), 8000);
  // Its outline the box's own line: inside its top and sides (5 inset shadows of the box's border color) and round each flare.
  const rest = await button.evaluate((b) => {
    const line = getComputedStyle(document.querySelector(".composer-box")).borderTopColor;
    const insets = getComputedStyle(b).boxShadow.split(/,(?![^(]*\))/).filter((shadow) => shadow.includes("inset") && shadow.trim().startsWith(line)).length;
    const flares = ["::before", "::after"].every((flare) => getComputedStyle(b, flare).backgroundImage.includes(line));
    return { left: b.querySelectorAll(".ship-meteor").length, down: new DOMMatrix(getComputedStyle(b).transform).m42, corners: getComputedStyle(b).borderBottomLeftRadius, color: getComputedStyle(b).backgroundColor, box: getComputedStyle(document.querySelector(".composer-box")).backgroundColor, insets, flares };
  });
  const allowed = new Set(["transform", "opacity", "scale", "translate", "borderBottomLeftRadius", "borderBottomRightRadius", "borderTopLeftRadius", "borderTopRightRadius", "boxShadow", "height", "width", "fontSize", "paddingLeft", "paddingRight", "backgroundColor", "color"]);
  check(
    lookBefore === null && sky.attached && sky.morph === "attach" && sky.meteors === 3 && sky.stars === 0 && !!stillAfter && rest.left === 0 && rest.down === 9 && rest.corners === "0px" && rest.color === rest.box && rest.insets === 5 && rest.flares && moving.length > 0 && moving.every((key) => allowed.has(key)),
    "Auto-push picked: it drops onto the input box as its tag, in the box's own color, three shooting stars crossing it, only places, sizes, opacities, corners, colors and shadow moving; then still, sat on the box (9 down, square bottom corners), the box's own outline round its top and flares, nothing left running",
    { lookBefore, sky, moving: [...new Set(moving)], stillAfter, rest },
  );
  const picked = readJson(path.join(DATA, "ship.json"), {});
  check(picked.mode === "auto-push", "3 pressed: Auto-push picked, kept", picked.mode);
  const attached = () => button.evaluate((b) => b.hasAttribute("data-attached"));
  // A commit by hand: the page shown it (a hidden window reads no status by itself), as its task's shown idle again.
  const nudge = () => page.evaluate(([projectId, worktree]) => window.api.shipIdle(projectId, worktree), ["p-demo", TASK]);
  /** Its last round, once one of the commit `sha` is over. */
  const roundAt = (sha) => until(() => ((m) => m?.review?.state === "done" && m.review.head === sha && m.review)(marksOf()), 60000);
  const FOUND = "Reviewers found problems (round ";

  // ---- its agents done (shown idle with work): Review taken by itself, a round of its reviewers (its project's, on its
  // newest commit), nothing asked of its swarm for it; passed, nothing said; Push asked by itself, the Push skill attached
  const firstRound = await roundAt(first);
  const pushAsked = await until(() => asks().length >= 1 && asks()[0], 40000);
  check(
    !!firstRound && firstRound.n === 1 && firstRound.failed.length === 0 && same(verdicts(first), ["passed"]) && same(pushAsked, { text: "Push this branch", files: ["push.md"] }) && marksOf()?.review?.state === "done",
    "its agents done: Review by itself, a round of its project's reviewers on its newest commit (no message for it); passed, Push asked by itself, the Push skill attached",
    { firstRound, verdicts: verdicts(first), pushAsked, asks: asks().map((a) => a.text.slice(0, 40)) },
  );
  // ---- its swarm didn't push (that turn over, its work as it was): the step's yours: the green button pops up, Push, never
  // asked by itself twice at one commit
  const popped = await until(async () => (await main.textContent()) === "Push" && !(await attached()), 20000);
  await sleep(1500);
  check(!!popped && asks().length === 1, "its swarm didn't push: the green button pops up off the box, Push, yours (never asked by itself twice at one commit)", { asks: asks().map((a) => a.text) });
  await main.click();
  const clickedPush = await until(() => asks().length === 2 && asks()[1], 15000);
  check(same(clickedPush, { text: "Push this branch", files: ["push.md"] }), "Push clicked: its push asked, as a click says it, the Push skill attached", clickedPush);
  // ---- pushed: nothing next: its tag on the box again, Auto-push, saying what it does
  push();
  const resting = await until(async () => (await main.textContent()) === "Auto-push" && (await attached()) && !!marksOf()?.asked?.over, 20000);
  check(!!resting && (await tipOf(main)) === "Pushes if reviews pass", "pushed: nothing next: its tag on the box again, Auto-push, saying what it does", { label: await main.textContent() });

  // ---- Fix failures on, work its reviewer fails: the round's failure goes back to its swarm, to fix; it doesn't, so Push
  // waits (Push anyway off): the green button pops up, Push, its tooltip who failed it; fixed (a commit), its turn over: a
  // second round, by itself; passed: Push asked by itself
  const setting = async (name, on) => {
    await button.locator(".ship-button-more").click();
    await menu.waitFor();
    const sw = menu.locator(".ship-setting", { hasText: name }).locator(".switch");
    if ((await sw.getAttribute("aria-checked")) !== String(on)) await sw.click();
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  };
  await setting("Fix failures", true);
  const before = asks().length;
  const failing = commit("more.md", "do not ship\n", "Add more");
  await nudge();
  const failedRound = await roundAt(failing);
  const told = await until(() => asks().slice(before).find((a) => a.text.startsWith(FOUND)), 30000);
  const heldPush = await until(async () => (await main.textContent()) === "Push" && !(await attached()), 30000);
  const heldTip = await tipOf(main);
  check(
    !!failedRound && same(failedRound.failed, ["Code quality"]) && !!told && told.text.startsWith(`${FOUND}1)\n\nCode quality: `) && told.text.endsWith("Fix them and commit: once your turn's over, they review it again.") && !!heldPush && heldTip === "Code quality failed" && !asks().slice(before).some((a) => a.text.startsWith("Push")),
    "Fix failures on, its reviewer fails the work: what it found goes back to the swarm, to fix; not fixed, Push waits for the reviews (anyway off): popped, its tooltip who failed it",
    { failedRound, told: told?.text, heldTip, asks: asks().slice(before).map((a) => a.text.slice(0, 40)) },
  );
  const beforeFix = asks().length;
  // Its fix, as the mock reviewer reads it: a commit whose changes don't say it.
  const fixCommit = commit("fixed.md", "Fixed\n", "Fix the review");
  await nudge();
  const fixedRound = await roundAt(fixCommit);
  const pushFixed = await until(() => asks().slice(beforeFix).find((a) => a.text === "Push this branch"), 40000);
  check(!!fixedRound && fixedRound.n === 2 && fixedRound.failed.length === 0 && !!pushFixed, "fixed, its turn over: a second round by itself (the loop), passed: Push asked by itself", { fixedRound, asks: asks().slice(beforeFix).map((a) => a.text.slice(0, 40)) });
  push();
  await setting("Push anyway", true);
  const beforeAnyway = asks().length;
  commit("anyway.md", "do not ship\n", "Ship anyway");
  await nudge();
  const anywayPush = await until(() => asks().slice(beforeAnyway).find((a) => a.text === "Push this branch"), 60000);
  check(!!anywayPush && (marksOf()?.review?.failed ?? []).includes("Code quality"), "Push anyway on: its reviews failed, Push asked by itself all the same", { review: marksOf()?.review, asks: asks().slice(beforeAnyway).map((a) => a.text.slice(0, 40)) });
  await setting("Fix failures", false);
  await setting("Push anyway", false);
  push();
  await until(async () => (await main.textContent()) === "Auto-push" && (await attached()), 20000);

  // ---- Push's Manual (← then 1): new work: the green button pops up, Review, Skip beside it; Skip: Push (its Review skipped
  // for its work as it is); Push clicked: its push asked
  await button.locator(".ship-button-more").click();
  await menu.waitFor();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("1");
  const manualPicked = await until(() => readJson(path.join(DATA, "ship.json"), {}).mode === "push", 3000);
  const skipped = commit("skip.md", "Skip it\n", "Skip the review");
  await nudge();
  const reviewFirst = await until(async () => (await main.textContent()) === "Review" && !(await attached()) && (await button.locator(".ship-button-skip").count()) === 1, 20000);
  check(!!manualPicked && !!reviewFirst && same(verdicts(skipped), []), "Push's Manual, new work: the green button pops up, Review, Skip beside it; nothing reviewed by itself", { label: await main.textContent(), verdicts: verdicts(skipped) });
  await button.locator(".ship-button-skip").click();
  const pushNext = await until(async () => (await main.textContent()) === "Push" && (await button.locator(".ship-button-skip").count()) === 0, 10000);
  // Push shows at once (the page first); the skip's saved a moment after.
  const skipSaved = await until(() => marksOf()?.review?.state === "skipped" && marksOf().review.sign.startsWith(skipped), 10000);
  check(!!pushNext && !!skipSaved, "Skip clicked: its Review skipped for its work as it is: Push", { marks: marksOf() });
  const beforeManual = asks().length;
  await main.click();
  const manualPush = await until(() => asks().length === beforeManual + 1 && asks().at(-1), 15000);
  check(same(manualPush, { text: "Push this branch", files: ["push.md"] }), "Push clicked: its push asked, the Push skill attached", manualPush);
  push();
  // In Push's modes a push leaves no changes: a branch's lines count from its last push (origin's branch).
  const linesOf = () => page.evaluate((worktree) => window.api.getStatus("p-demo").then((all) => all[worktree]?.total ?? null), TASK);
  const pushedLines = await until(async () => ((t) => t?.added === 0 && t.removed === 0 && t)(await linesOf()), 15000);
  const pushedTag = await until(async () => (await button.count()) === 1 && (await attached()) && (await main.textContent()) === "Manual", 15000);
  check(!!pushedLines && !!pushedTag, "pushed: its lines count from its last push, none left; the button stays, on the box as the mode's tag (Manual)", { lines: await linesOf(), label: await main.textContent() });

  // ---- new work again: Review; clicked, a round of its reviewers (nothing asked of its swarm); passed: Push
  const reviewed = commit("review.md", "Review it\n", "Review this");
  await nudge();
  await until(async () => (await main.textContent()) === "Review", 20000);
  const beforeReview = asks().length;
  await main.click();
  const clickedRound = await roundAt(reviewed);
  const afterReview = await until(async () => (await main.textContent()) === "Push" && !(await attached()), 30000);
  check(!!clickedRound && clickedRound.failed.length === 0 && same(verdicts(reviewed), ["passed"]) && !!afterReview && asks().length === beforeReview, "Review clicked: a round of its reviewers, nothing asked of its swarm; passed: Push", { clickedRound, verdicts: verdicts(reviewed), asks: asks().slice(beforeReview).map((a) => a.text) });

  // ---- run_reviewers, its swarm's own ask: its project's reviewers asked of its newest commit, each verdict given back
  const ownAsk = commit("own.md", "Own review\n", "Ask them yourself");
  await say(page, "/tool run_reviewers {}");
  const ran = await until(() => same(verdicts(ownAsk), ["passed"]) && verdicts(ownAsk), 60000);
  check(!!ran, "run_reviewers: its project's reviewers review its newest commit, asked, their verdicts given back", verdicts(ownAsk));
  push();

  // ---- Auto-review (← then 2): new work: Review by itself, a round; passed: Push, yours, popped
  await button.locator(".ship-button-more").click();
  await menu.waitFor();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("2");
  await until(() => readJson(path.join(DATA, "ship.json"), {}).mode === "auto-review", 3000);
  const beforeAutoReview = asks().length;
  const autoWork = commit("auto-review.md", "Reviewed\n", "Review by itself");
  await nudge();
  const pushYours = await until(async () => same(verdicts(autoWork), ["passed"]) && (await main.textContent()) === "Push" && !(await attached()), 40000);
  check(!!pushYours && asks().length === beforeAutoReview, "Auto-review: Review by itself, a round; passed: Push, yours, popped (nothing asked of its swarm)", { verdicts: verdicts(autoWork), asks: asks().slice(beforeAutoReview).map((a) => a.text) });
  push();

  // ---- Auto-PR, its pull request open: new work: Review by itself, a round; passed: Merge PR, yours, popped
  fs.writeFileSync(GH.prs, JSON.stringify(pr("OPEN")));
  checksSay("SUCCESS");
  await page.evaluate(() => window.api.setShipMode("auto-pr"));
  const beforePr = asks().length;
  const prWork = commit("pr.md", "For the PR\n", "Ready the PR");
  push();
  await nudge();
  const mergeYours = await until(async () => same(verdicts(prWork), ["passed"]) && (await main.textContent()) === "Merge PR" && !(await attached()), 40000);
  check(!!mergeYours && asks().slice(beforePr).every((a) => !a.text.startsWith("Merge")), "Auto-PR: Review by itself, a round; passed: Merge PR, yours, popped; nothing merged by itself", { verdicts: verdicts(prWork), asks: asks().slice(beforePr).map((a) => a.text) });

  // ---- the pull request's Manual, its pull request open: new work reviewed by itself all the same (a PR open is always
  // reviewed, no Review click); passed: Merge PR, yours
  await page.evaluate(() => window.api.setShipMode("pr"));
  const manualPr = commit("manual-pr.md", "Reviewed by itself\n", "Ready it by hand");
  push();
  await nudge();
  const manualMerge = await until(async () => same(verdicts(manualPr), ["passed"]) && (await main.textContent()) === "Merge PR" && !(await attached()), 40000);
  check(!!manualMerge, "the pull request's Manual, its PR open: new work reviewed by itself, no Review click; passed: Merge PR, yours", { verdicts: verdicts(manualPr), label: await main.textContent() });

  // ---- Auto-merge: its work reviewed (Manual's round): Merge asked by itself, the Merge PR skill attached; merged on
  // GitHub: nothing to ship, the button on the box as the mode's tag, never gone
  const beforeMerge = asks().length;
  await page.evaluate(() => window.api.setShipMode("auto-merge"));
  await nudge();
  const mergeAsked = await until(() => asks().length >= beforeMerge + 1 && asks()[beforeMerge], 40000);
  check(same(mergeAsked, { text: "Merge PR #7", files: ["merge-pr.md"] }), "Auto-merge: its reviews passed: Merge asked by itself, the Merge PR skill attached", mergeAsked);
  const skillFrom = (chat()?.messages ?? []).findLast((m) => m.role === "user")?.parts?.filter((p) => p.type === "file").map((p) => p.from);
  check(same(skillFrom, ["Settings › Skills"]), "the skill's file says where it came from, as its button's does: Settings › Skills", skillFrom);
  fs.writeFileSync(GH.prs, JSON.stringify(pr("MERGED")));
  const mergedSeen = await until(() => page.evaluate((worktree) => window.api.getStatus("p-demo").then((all) => all[worktree]?.merge === "merged"), TASK), 30000);
  const kept = await until(async () => (await button.count()) === 1 && (await attached()) && (await main.textContent()) === "Auto-merge", 10000);
  check(!!mergedSeen && !!kept, "merged on GitHub: nothing to ship, the button stays, on the box as the mode's tag (Auto-merge)", { merged: !!mergedSeen, buttons: await button.count(), label: await main.textContent() });
  // Its next step looked for (as a turn's end does): the task goes on past its merged pull request at once, on a new branch
  // off origin's main, nothing changed.
  await nudge();
  const branchNow = () => {
    try {
      return git(TASK, "symbolic-ref", "--short", "HEAD");
    } catch {
      return null;
    }
  };
  const onward = await until(() => branchNow() === "feature-2" && git(TASK, "status", "--porcelain") === "" && git(TASK, "rev-parse", "HEAD") === git(REPO, "rev-parse", "origin/main"), 20000);
  check(!!onward, "merged: the task goes on at once on a new branch off origin's main (feature-2), nothing changed", { branch: branchNow(), status: git(TASK, "status", "--porcelain") });

  check(logs.length === 0, "no errors or warnings in the console", logs);
  await app.close();
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
