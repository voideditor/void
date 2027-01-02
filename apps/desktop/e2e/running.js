// What a chat has running (docs/design.md, Running), in the conversation and the side column's Background tab: a background
// command and a background agent in one line, "1 background agent and 1 command running", which opens the
// Background tab: Running now and Past (folded at first), a card each (its kind's icon named by a tooltip; Stop on those still
// going), one clicked opening its page in the tab (Back, Background › its name; a command's terminal as it prints, an agent's
// steps as they come); its line in the chat opens it too. Commands show just the program, their full text on click. A state
// icon instead of a written status. One its reply waited on isn't listed. The New tab offers Background. A command's line
// opens to what it printed; check_background's to its output. A reply that runs out of steps has Resume in the composer.
// PR bots reviewing its pull request are counted in the same line ("1 background agent, 1 command and 1 PR bot
// running"), which opens the tab on them, under Running. GitHub's a stand-in (fakes/github.js).
// Replies come from the mock model (--mock-ai), with its steps capped at 6 (VOID_MAX_STEPS).
// Usage: node e2e/running.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const APP = path.join(__dirname, "..");
const ELECTRON = require("electron");
const { fakeGitHub } = require("./fakes/github");
const { TMP } = require("./lib/scratch");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const { RETINA } = require("./lib/retina");
const { flashOf } = require("./lib/flash");
const WORK = path.join(TMP, "running");
const DATA = path.join(WORK, "data");
const MAIN = path.join(WORK, "demo-repo");
const REPO = path.join(WORK, "demo");
const HOME = path.join(WORK, "home");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), MAIN, HOME]) fs.mkdirSync(dir, { recursive: true });
const github = fakeGitHub(WORK, "acme/demo");
const env = { ...process.env, ...github.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(MAIN, "README.md"), "# Demo\nhello world\n");
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", github.remote], ["push", "-q", "origin", "main"], ["worktree", "add", "-q", "-b", "work", REPO]]) execFileSync("git", args, { cwd: MAIN, env });
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify([{ id: "p-demo", name: "demo", path: MAIN }]));
fs.writeFileSync(path.join(DATA, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
fs.writeFileSync(path.join(DATA, "chat-settings.json"), JSON.stringify({ autoApprove: true }));
const CHAT = randomUUID();
const at = Date.now() - 60_000;
fs.writeFileSync(
  path.join(DATA, "threads", `${CHAT}.json`),
  JSON.stringify({ id: CHAT, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "work", title: "Work", createdAt: at, updatedAt: at, readAt: at, messages: [] }),
);
const saved = () => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${CHAT}.json`), "utf8"));
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;
// Reading a file, as the mock (an Anthropic model's) does: with Anthropic's own text editor tool.
const view = (file) => tool("str_replace_based_edit_tool", { command: "view", path: file });
const resultOf = (name) => saved().messages.at(-1)?.parts?.find((p) => p.type === `tool-${name}`)?.output;

(async () => {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--hidden", "--mock-ai", RETINA], env: { ...env, PATH: `${github.bin}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_MAX_STEPS: "6", VOID_PRS_EVERY_MS: "250" } });
  const page = await app.firstWindow();
  await page.waitForSelector(".sidebar .row");
  await page.locator('.kanban .task-row[data-title="Work"]').click();
  await page.locator(".thread-composer [role=textbox]").waitFor();
  // Its column starts hidden: the Background tab opens it, alone in it, with all its height.
  const replying = () => page.evaluate((id) => window.api.getState().then((s) => s.replying.includes(id)), CHAT);
  const ask = async (text, ms = 30000) => {
    const before = saved().messages.length;
    await page.fill(".thread-composer [role=textbox]", text);
    await page.press(".thread-composer [role=textbox]", "Enter");
    await until(async () => saved().messages.length >= before + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), ms);
  };
  // The chat's own replies (a run's tab, in the side column, has its own).
  const chatPane = page.locator(`.thread[data-chat="${CHAT}"] .messages:not([hidden])`);
  const strip = chatPane.locator(".messages-inner > .running");
  const stripSays = async () => ((await strip.count()) ? strip.locator(".tool-call-title").innerText() : null);
  const lastReply = () => chatPane.locator(".reply").last();

  // ---- a command: its line opens to what it printed (its exit code after it, where that isn't 0)
  await ask(tool("bash", { command: "echo printed-it; exit 3" }));
  const ran = lastReply().locator(".tool-call").last();
  await ran.locator(".tool-call-head").click();
  const printed = await ran.locator(".tool-call-body").innerText().catch(() => "");
  check(printed.includes("printed-it") && printed.includes("Exit code 3"), "a command's line opens to what it printed, and its exit code", printed);

  // ---- a command and a background agent in one line at the end of the conversation
  const script = "printf 'tick-1\\n'; for i in $(seq 2 20); do echo tick-$i; sleep 0.2; done\n  sleep 60.4471";
  await ask(tool("bash", { command: script, run_in_background: true }));
  const command = resultOf("bash")?.id;
  // No model turn or agent is active. The command alone keeps the task working in both lists.
  const arrow = page.locator('.tree .row-expand[aria-label="Sessions"]').first();
  if ((await arrow.getAttribute("aria-expanded")) !== "true") await arrow.click();
  const sidebarTask = page.locator(".project-tasks .row", { hasText: "Work" });
  const dot = '[data-activity="running"]';
  const busy = () => sidebarTask.locator(dot).isVisible();
  await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
  const task = page.locator('.kanban .task-row[data-title="Work"]');
  await task.waitFor();
  check(!(await replying()) && await until(async () => (await busy()) && task.locator(dot).isVisible()), "a background command alone shows Working in the sidebar and on the board");
  await task.click();
  await ask(tool("start_background_agent", { title: "Look around", prompt: [view("README.md"), tool("bash", { command: "sleep 60.4472" })].join("\n") }));
  const agent = resultOf("start_background_agent")?.id;
  const said = await until(async () => ((await stripSays()) === "1 background agent and 1 command running" ? stripSays() : null), 8000);
  const recap = await strip.evaluate((s) => ({
    layers: !!s.querySelector(".running-line > .lucide-layers"),
    spins: !!s.querySelector(".running-line > .spin"),
    arrow: !!s.querySelector(".running-line > .lucide-arrow-up-right"),
    rows: s.querySelectorAll(".list-item").length,
  }));
  check(said === "1 background agent and 1 command running" && recap.layers && !recap.spins && !recap.arrow && recap.rows === 0, "the Background link shows both counts with the tab's static Layers icon and no arrow", { said, recap });
  // Their lines in the chat link to the tab with static icons and only the program name for a command.
  const lines = await chatPane.locator(".tool-call[data-work]").evaluateAll((all) => all.map((l) => ({
    work: l.dataset.work, text: l.textContent, spins: !!l.querySelector(".spin"), arrow: !!l.querySelector(".lucide-arrow-up-right"),
    agent: !!l.querySelector(".lucide-sparkles"), command: !!l.querySelector(".lucide-square-terminal"),
  })));
  const commandLine = lines.find((l) => l.work === command);
  check(lines.length === 2 && lines.every((l) => !l.spins && l.arrow && !l.agent && !l.command) && commandLine?.text === "Running printf",
    "their lines in the chat: their words first, no icon before them, an arrow for the page and only the program for the command", lines);
  // Each goes to the Background tab: a button's fill as it's pointed at, as the line counting them has.
  const fillOf = async (line) => {
    await line.hover();
    return line.evaluate((el) => getComputedStyle(el).backgroundColor);
  };
  const fills = [await fillOf(chatPane.locator(".tool-call[data-work] > .tool-call-head").last()), await fillOf(strip.locator(".running-line"))];
  await page.mouse.move(0, 0);
  const unfilled = await strip.locator(".running-line").evaluate((el) => getComputedStyle(el).backgroundColor);
  check(fills.every((fill) => fill !== "rgba(0, 0, 0, 0)" && fill === fills[0]) && unfilled === "rgba(0, 0, 0, 0)", "pointed at, their lines and the one counting them fill as a button does", { fills, unfilled });

  // A long checklist scrolls internally, while its turn runs (held here by a question that waits: once a turn's over there's no
  // plan box, the user's call, Dec 31). The Background link below it scrolls with the chat.
  const asked = saved().messages.length;
  const checklist = tool("todo_write", { todos: Array.from({ length: 24 }, (_, i) => ({ content: `Check item ${i + 1}`, status: "pending" })) });
  await page.fill(".thread-composer [role=textbox]", [checklist, tool("ask_user_text", { question: "Shall I go on?" })].join("\n"));
  await page.press(".thread-composer [role=textbox]", "Enter");
  const goOn = page.locator(".asks .question-option-other textarea.question-other").last();
  await goOn.waitFor({ timeout: 15000 });
  await chatPane.locator(".chat-plan").waitFor();
  const scrolled = await chatPane.evaluate((pane) => {
    const line = pane.querySelector(".messages-inner > .running:last-child .running-line");
    const plan = pane.querySelector(".chat-plan");
    if (!line || !plan) return null;
    const { top, bottom } = pane.getBoundingClientRect();
    pane.scrollTop = 0;
    const away = line.getBoundingClientRect().top >= bottom;
    pane.scrollTop = pane.scrollHeight;
    const link = line.getBoundingClientRect();
    return { away, afterPlan: link.top >= plan.getBoundingClientRect().bottom, visible: link.height > 0 && link.top >= top && link.bottom <= bottom };
  });
  check(scrolled?.away && scrolled.afterPlan && scrolled.visible, "The Background link follows the checklist, scrolls out of view with the chat and returns at the bottom", scrolled);
  // Answered, its turn ends: no plan box, its call a line in its reply.
  await goOn.fill("Yes");
  await goOn.press("Enter");
  await until(async () => saved().messages.length >= asked + 2 && saved().messages.at(-1).role === "assistant" && !(await replying()), 30000);
  check(!!(await until(async () => (await chatPane.locator(".chat-plan").count()) === 0 && (await lastReply().locator(".todo").count()) === 1, 5000)), "its turn over, no plan box: its call a line in its reply");

  // ---- the task's agent: its tab's dot says it's at work, not a count in the Main agent's chat (the user's call, Dec 22)
  await ask(tool("start_session", { title: "Draft a page", prompt: tool("bash", { command: "sleep 60.4473" }) }));
  const branch = resultOf("start_session");
  const tabLit = await until(() => page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .activity-dot${dot}`).isVisible(), 5000);
  const background = strip.locator(".running-line");
  check(tabLit && (await strip.locator('[role="status"]').count()) === 0 && (await strip.allInnerTexts()).length === 1 && (await background.innerText()) === "1 background agent and 1 command running",
    "a task's agent at work: its tab's dot, and only the Background link in the Main agent's chat", await strip.allInnerTexts());
  await page.locator(`.main-header .main-tab-item[data-place="Agent 1"] .main-tab`).click();
  const agentChat = page.locator(`.thread[data-chat="${branch.id}"]`);
  await agentChat.locator(".thread-composer [role=textbox]").waitFor();
  const agentLines = await agentChat.locator(".running:visible").allInnerTexts();
  check(agentLines.length === 0, "the agent's own chat doesn't show its parent's counts", agentLines);
  await page.locator(`.main-header .main-tab-item[data-place="Main agent"] .main-tab`).click();

  // ---- the line clicked: the side column's Background tab, Running now, a card each, newest first, with Stop
  await background.click();
  const runningTab = page.locator('.side-tab.selected[data-side-tab="running"]');
  await runningTab.waitFor({ timeout: 5000 });
  const cards = (part) =>
    page.locator(`.side-body .running-part[data-part="${part}"] .running-row`).evaluateAll((all) =>
      all.map((c) => ({
        key: c.dataset.running, label: c.querySelector(".label")?.textContent, text: c.textContent,
        mono: c.querySelector(".running-preview") ? getComputedStyle(c.querySelector(".running-preview")).fontFamily : null,
        // At it, the at-work dot a session's row has (the user's call, Dec 22), at its right end, as every status is (Dec 26).
        last: !!c.lastElementChild?.matches(".state-icon"),
        state: c.querySelector(".state-icon")?.getAttribute("aria-label"), busy: !!c.querySelector('.state-icon > .activity-dot[data-activity="running"]'),
        time: c.querySelector(".list-time")?.textContent, stop: !!c.querySelector('button[aria-label="Stop"]'),
        height: Math.round(c.getBoundingClientRect().height), top: Math.round(c.getBoundingClientRect().top), bottom: Math.round(c.getBoundingClientRect().bottom),
      })),
    );
  const now = await until(async () => {
    const got = await cards("Running");
    return got.length === 2 && got;
  }, 5000);
  check(
    (await runningTab.innerText()).trim() === "Background" &&
      now?.[0]?.key === `work:${agent}` && now[0].label === "Look around" && now[0].state === "Working" &&
      now[1]?.key === `work:${command}` && now[1].label === "printf" && now[1].state === "Running" && /mono|Menlo|monospace/i.test(now[1].mono ?? "") &&
      now.every((c) => c.last && c.busy && c.stop && c.text === c.label + c.time && /^\d+s$/.test(c.time ?? "") && c.height === 36) && now[1].top - now[0].bottom === 0 && (await page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading .kanban-count').innerText()) === "0",
    "Background lists agents and commands under Running in adjacent 36px rows, newest first, with only the program in monospace, duration, Stop, then a status icon at its right end. Past shows 0.",
    now,
  );
  // Clicked with its tab open already, in front or behind another: that tab's lit, as any that's gone back to (docs/design.md, Lit).
  // Just made, or picked in the bar, it isn't.
  const litTab = () => page.evaluate(() => document.querySelector(".side-tab[data-linked]")?.dataset.sideTab ?? null);
  const madeLit = await litTab();
  await page.click('.side-tabs button[aria-label="New tab"]');
  await page.locator('.side-tab.selected[data-side-tab="new"]').waitFor({ timeout: 5000 });
  // The New tab says how many are running, right after Background.
  const runningCount = page.locator(".side-new-option", { hasText: "Background" }).locator(".count");
  const counted = { text: await runningCount.textContent({ timeout: 5000 }).catch(() => null), says: await runningCount.getAttribute("aria-label", { timeout: 1000 }).catch(() => null) };
  check(counted.text === "2" && counted.says === "2 running", "the New tab says how many are running, after Background", counted);
  await page.locator('.side-tab[data-side-tab="running"] .side-tab-main').click();
  await runningTab.waitFor({ timeout: 5000 });
  const picked = await litTab();
  await background.click();
  const inFront = await until(litTab, 3000);
  await page.locator('.side-tab[data-side-tab="new"] .side-tab-main').click();
  // Out now, so what's lit next is the next click's.
  await page.evaluate(() => document.querySelector(".side-tab[data-linked]")?.removeAttribute("data-linked"));
  await background.click();
  await runningTab.waitFor({ timeout: 5000 });
  const wasBehind = await until(litTab, 3000);
  await page.locator('.side-tab[data-side-tab="new"]').hover();
  await page.locator('.side-tab[data-side-tab="new"] .side-tab-close').click();
  // Clicked, and another chat with a Background of its own shown before the tab's lit: that one's isn't.
  const toChat = (place) => page.locator(`.main-header .main-tab-item[data-place="${place}"] .main-tab`).click();
  await toChat("Agent 1");
  await agentChat.locator(".thread-composer [role=textbox]").waitFor();
  // Its column, hidden and empty till now, shown on its New tab and Background picked there (it has no key of its own now: the
  // user's call, Jan 1, only Side Chat and Terminal keep one).
  await page.click('.panel-toggles button[aria-label="Side panel"]');
  await page.locator(".side-body .side-new-option", { hasText: "Background" }).click();
  await runningTab.waitFor({ timeout: 5000 });
  await toChat("Main agent");
  await background.waitFor();
  const elsewhere = await page.evaluate(async (chat) => {
    document.querySelector(`.thread[data-chat="${chat}"] .running-line`).click();
    document.querySelector('.main-header .main-tab-item[data-place="Agent 1"] .main-tab').click();
    await new Promise((done) => setTimeout(done, 300));
    return { shown: document.querySelector(".main-header .main-tab-item.selected")?.dataset.place, tab: !!document.querySelector('.side-tab[data-side-tab="running"]'), lit: !!document.querySelector(".side-tab[data-linked]") };
  }, CHAT);
  await toChat("Main agent");
  await runningTab.waitFor({ timeout: 5000 });
  check(elsewhere.shown === "Agent 1" && elsewhere.tab && !elsewhere.lit, "the line clicked, then another chat shown at once: its own Background isn't lit", elsewhere);
  check(madeLit === null && inFront === "running" && picked === null && wasBehind === "running", "the line clicked with Background open already, in front or behind: its tab's lit; just made, or picked in the bar, it isn't", { madeLit, inFront, picked, wasBehind });
  // The task's agent stopped (its turn: interrupt_agent), so its count goes and the Background link is the line left.
  await ask(tool("interrupt_agent", { agent: branch.id }));
  // Its heading: its name, how many, its caret turned down (open).
  const heading = await page.locator('.side-body .running-part[data-part="Running"] > .kanban-heading').evaluate((h) => ({ text: h.textContent, count: h.querySelector(".kanban-count")?.textContent, open: h.getAttribute("aria-expanded") }));
  check(heading.text === "Running2" && heading.count === "2" && heading.open === "true", "its heading: its name, how many, open", heading);
  // Past starts folded, even with no rows. It still opens and closes.
  const pastFold = page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading');
  const pastOpen = () => pastFold.getAttribute("aria-expanded");
  const initial = await pastOpen();
  await pastFold.click();
  const opened = await pastOpen();
  await pastFold.click();
  check(initial === "false" && opened === "true" && (await pastOpen()) === "false" && !(await cards("Past")).length,
    "Past starts folded; even empty, its arrow opens and folds it", { initial, opened });
  // Each kind's icon, named by its tooltip: Sparkles for the agent, SquareTerminal for the command.
  const kindIcons = await Promise.all([`work:${agent}`, `work:${command}`].map((key) => page.locator(`.side-body .running-row[data-running="${key}"] .running-kind svg`).first().getAttribute("class")));
  const tips = [];
  for (const key of [`work:${agent}`, `work:${command}`]) {
    await page.locator(`.side-body .running-row[data-running="${key}"] .running-kind`).hover();
    tips.push(await page.locator(".tooltip").first().innerText().catch(() => null));
    await page.mouse.move(0, 0);
    await until(async () => (await page.locator(".tooltip").count()) === 0, 2000);
  }
  check(JSON.stringify(tips) === JSON.stringify(["Background agent", "Background command"]) && /\blucide-sparkles\b/.test(kindIcons[0] ?? "") && /\blucide-square-terminal\b/.test(kindIcons[1] ?? ""), "each card's kind and tooltip: Background agent (Sparkles), Background command (SquareTerminal)", { tips, kindIcons });

  // ---- its filter by type, a board's (Filter.tsx), at each heading's right end (Andrew's calls, Dec 27: "put a filter icon on the
  // right", "both running and past should have a filter icon"), its caret being after its count (Dec 28), each its own section's: a menu of each kind by its rows' icon, any number on, their icons in its button, the counts too; Clear, all again
  const filter = page.locator('.side-body .running-part[data-part="Running"] > .heading-tools > .filter-button');
  const atRight = await filter.evaluate((el) => Math.round(el.closest(".running-part").querySelector(".kanban-heading").getBoundingClientRect().right - el.getBoundingClientRect().right));
  // There as a board heading's + is, while its heading's pointed at, and always while anything's picked in it (Andrew's call, Dec 29).
  const seen = () => filter.evaluate((el) => getComputedStyle(el).opacity === "1");
  await page.mouse.move(0, 0);
  const there = { rest: !(await until(async () => !(await seen()), 2000)) };
  await page.locator('.side-body .running-part[data-part="Running"] > .kanban-heading').hover();
  there.pointed = await seen();
  // The pointer gone, it's gone with it, in the same frame (the user's call, Jan 2: it was "delayed to disappear").
  await filter.evaluate((el) => {
    const heading = el.closest(".running-part").querySelector(".kanban-heading");
    window.__filterLeft = new Promise((done) => heading.addEventListener("pointerleave", () => requestAnimationFrame(() => done(getComputedStyle(el).opacity)), { once: true }));
  });
  await page.mouse.move(0, 0);
  there.left = (await page.evaluate(() => window.__filterLeft)) === "1";
  await filter.click();
  const menu = page.locator(".menu");
  await menu.waitFor();
  const options = await menu.locator(".menu-item").evaluateAll((els) => els.map((el) => ({ name: el.querySelector(".label")?.textContent, icon: el.querySelector("svg")?.getAttribute("class") ?? "" })));
  // One thing to filter by: no heading over it (Andrew's call, Dec 29).
  const headings = await menu.locator(".menu-label").count();
  const pick = (name) => page.getByRole("menuitem", { name, exact: true }).click();
  const shown = async () => ({ keys: (await cards("Running")).map((c) => c.key), count: await page.locator('.side-body .running-part[data-part="Running"] > .kanban-heading .kanban-count').innerText(), on: await filter.getAttribute("aria-description") });
  await pick("Agents");
  const byType = { agents: await shown() };
  await pick("Commands");
  byType.both = await shown();
  const pastFilter = await page.locator('.side-body .running-part[data-part="Past"] > .heading-tools > .filter-button').evaluateAll((all) => all.map((el) => el.getAttribute("aria-description")));
  await pick("Agents");
  byType.commands = await shown();
  await pick("Commands");
  await pick("PR bots");
  byType.bots = await shown();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(0, 0);
  there.picked = await seen();
  await filter.click();
  await pick("Clear");
  await menu.waitFor({ state: "detached" });
  byType.all = await shown();
  const [one, two] = [`work:${agent}`, `work:${command}`];
  check(
    atRight === 6 && same(there, { rest: false, pointed: true, left: false, picked: true }) && same(pastFilter, [null]) && same(options.map((o) => o.name), ["Agents", "Commands", "PR bots"]) && headings === 0 && options[0].icon.includes("lucide-sparkles") && options[1].icon.includes("lucide-square-terminal") && options[2].icon.includes("bot-icon") &&
      same(byType, {
        agents: { keys: [one], count: "1", on: "Agents" },
        both: { keys: [one, two], count: "2", on: "Agents, Commands" },
        commands: { keys: [two], count: "1", on: "Commands" },
        bots: { keys: [], count: "0", on: "PR bots" },
        all: { keys: [one, two], count: "2", on: null },
      }),
    "its filter, at its right, as far in as a board heading's +, there while its heading's pointed at or it's on: each kind by its icon, any of them on, their rows alone and the counts too; Clear, all of them again; Past's its own, not on with it",
    { atRight, there, pastFilter, options, headings, byType },
  );

  // ---- the command's card clicked: its page in the tab, Back and Background › the command, how it stands (no Stop: that's on its
  // card); its terminal, the command after a prompt, then its output as it prints it, in a box as tall as what it shows up to
  // 14 rows, which it then scrolls in (the page doesn't grow)
  await page.locator(`.side-body .running-row[data-running="work:${command}"]`).click();
  const terminal = ".side-body .running-item .run-terminal";
  const screen = () => page.locator(`${terminal} .xterm-rows`).innerText().catch(() => "");
  const output = await until(async () => {
    const text = await screen();
    return text.includes("tick-20") && text;
  }, 10000);
  const page1 = await page.evaluate((terminal) => {
    const box = document.querySelector(terminal)?.getBoundingClientRect();
    const rows = document.querySelectorAll(`${terminal} .xterm-rows > div`);
    const body = document.querySelector(".side-body").getBoundingClientRect();
    return {
      crumb: document.querySelector(".side-body .sub-bar .crumb")?.textContent,
      title: document.querySelector(".side-body .sub-bar .running-command")?.textContent,
      state: document.querySelector(".side-body .running-item .run-head > .state-icon:last-child")?.getAttribute("aria-label"),
      // ← Background one button, Back's arrow in it (no Back of its own beside it).
      back: !!document.querySelector(".side-body .sub-bar > .crumb:first-child > svg.crumb-arrow.lucide-arrow-left") && !document.querySelector(".side-body .sub-bar .bar-back"),
      head: document.querySelector(".side-body .running-item .run-head")?.innerText ?? "",
      buttons: document.querySelectorAll(".side-body .running-item .run-head button").length,
      tabs: [...document.querySelectorAll(".side-tab .label")].map((l) => l.textContent),
      rows: rows.length,
      tall: box ? Math.round(box.height - (rows.length * (rows[0]?.getBoundingClientRect().height ?? 0) + 16)) : null,
      room: box ? Math.round(body.bottom - box.bottom) : null,
    };
  }, terminal);
  check(
    !!output && page1.crumb === "Background" && page1.title === "printf" && page1.back && page1.state === "Running" && /^\d+s$/.test(page1.head) && page1.buttons === 0 && JSON.stringify(page1.tabs) === JSON.stringify(["Background"]) && page1.rows === 14 && Math.abs(page1.tall ?? 99) <= 2 && (page1.room ?? 0) > 100,
    "its page: Background › printf, state icon and time (no Stop), then terminal output as it prints, 14 rows at most (21 lines here), the page not grown",
    { output: output && output.slice(-120), ...page1 },
  );
  // Open the program's crumb: the complete, copyable command, including line breaks and indentation.
  const crumb = page.locator(".side-body .sub-bar .running-command");
  const full = page.getByRole("dialog", { name: "Full command" });
  check((await crumb.getAttribute("aria-expanded")) === "false" && !(await full.count()), "the command starts collapsed");
  await crumb.click();
  const expanded = await full.locator(".code").evaluate((el) => ({
    text: el.textContent, selectable: getComputedStyle(el).userSelect, wrapped: el.scrollWidth <= el.clientWidth && getComputedStyle(el).whiteSpace === "pre-wrap",
  }));
  check(expanded.text === script && expanded.selectable === "text" && expanded.wrapped && (await crumb.getAttribute("aria-expanded")) === "true",
    "the program opens the original script, wrapped and selectable", expanded);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text) => { window.copied = text; };
  });
  await full.getByRole("button", { name: "Copy" }).click();
  check((await page.evaluate(() => window.copied)) === script, "Copy copies the whole script");
  // Copy's tooltip gone first, or Escape closes that alone: so soon after the filter's, it shows at once, even as it's clicked.
  await page.mouse.move(0, 0);
  await page.locator(".tooltip").first().waitFor({ state: "detached" });
  await page.keyboard.press("Escape");
  await full.waitFor({ state: "hidden" });
  check((await crumb.getAttribute("aria-expanded")) === "false" && await page.locator(terminal).isVisible(), "Escape dismisses just the command");
  // Back, to the list: the command's row flashing there, as a moved row does (the user's call, Dec 22: "highlights the thing
  // in a blue pang").
  await page.locator(".side-body .sub-bar > .crumb").click();
  const cameBack = await flashOf(page, `.side-body .running-row[data-running="work:${command}"]`).catch(() => null);
  check((await page.locator(".side-body .running-page").count()) === 1 && JSON.stringify(cameBack) === JSON.stringify({ duration: 3200, on: "::before", ringed: false }), "Back: the list again, the command's row flashing blue", cameBack);

  // ---- the agent's line clicked: its page in the same tab, its run of calls closed at first, as a chat's are (the user's
  // call, Dec 22: "why on earth do all the tools start expanded"), its steps as they come once it's opened, no Stop on it
  await chatPane.locator(`.tool-call[data-work="${agent}"] .tool-call-head`).click();
  const run = page.locator(".side-body .running-item .run-view .tool-group-head").first();
  await run.waitFor({ timeout: 8000 });
  const closedAtFirst = (await run.getAttribute("aria-expanded")) === "false";
  await run.click();
  const steps = await until(async () => {
    const titles = await page.locator(".side-body .running-item .run-view .tool-call-title").allInnerTexts().catch(() => []);
    return titles.includes("Read README.md") && titles;
  }, 8000);
  check(
    closedAtFirst && !!steps && (await page.locator(".side-body .sub-bar .bar-title").innerText()) === "Look around" && (await page.locator('.side-tab[data-side-tab="running"]').count()) === 1 && (await page.locator(".side-body .running-item .run-head button").count()) === 0,
    "its line clicked: the background agent's page, in the same Background tab, its run of calls closed at first, its steps as they come once it's opened, no Stop on it",
    { closedAtFirst, steps },
  );

  // ---- Stop on its card leaves the command alone in the chat
  await page.locator(".side-body .sub-bar > .crumb").click();
  await page.locator(`.side-body .running-row[data-running="work:${agent}"] button[aria-label="Stop"]`).click();
  const left = await until(async () => ((await stripSays()) === "1 command running" ? stripSays() : null), 6000);
  await chatPane.locator(`.tool-call[data-work="${agent}"] .tool-call-head`).click();
  const head = page.locator(".side-body .running-item .run-head");
  const stoppedHead = await until(() => head.getByRole("img", { name: "Stopped" }).isVisible(), 6000);
  const stillTurning = await page.locator(".side-body .running-item .run-view .spin").count();
  check(await busy(), "stopping one of two background items keeps the task working");
  check(stoppedHead && !(await head.innerText()).includes("Stopped") && stillTurning === 0 && left === "1 command running",
    "Stop leaves only the command running and the agent's state icon is labeled Stopped", { stoppedHead, stillTurning, left });

  // ---- the crumb, back to the list: under Running, what goes (the command, its Stop); under Past, what's ended (the agent,
  // Stopped, when, no Stop). Stop on the command's row ends it, and nothing's running
  await page.locator(".side-body .sub-bar .crumb").click();
  await pastFold.locator("..").locator(".kanban-count", { hasText: "1" }).waitFor();
  check((await pastOpen()) === "false" && !(await cards("Past")).length, "Past counts a stopped agent without opening");
  await pastFold.click();
  const order = await until(async () => {
    const going = await cards("Running");
    const past = await cards("Past");
    return going.length === 1 && past.length === 1 && past[0]?.state === "Stopped" && !past[0].text.includes("Stopped") && [...going, ...past];
  }, 5000);
  check(
    order?.[0]?.key === `work:${command}` && order[0].stop && order[1]?.key === `work:${agent}` && !order[1].stop && order[1].time === "just now",
    "the crumb: the list again; under Running, what goes (the command, its Stop); under Past, what's ended (the agent, Stopped, when, no Stop)",
    order,
  );
  await page.locator(`.side-body .running-row[data-running="work:${command}"] button[aria-label="Stop"]`).click();
  const none = await until(async () => (await strip.count()) === 0 && (await cards("Running")).length === 0, 6000);
  check(await until(async () => (await sidebarTask.isVisible()) && !(await busy())), "Past items don't keep the task working");
  const stopped = await page.evaluate((id) => window.api.getState().then((s) => s.work[id]?.map((w) => ({ id: w.id, ended: w.endedAt !== null, stopped: w.stopped }))), CHAT);
  const ended = await cards("Past");
  check(
    !!none && stopped?.every((w) => w.ended && w.stopped) && ended.length === 2 && ended[0].key === `work:${command}` && ended.every((c) => !c.stop),
    "Stop on its row: the command ends; nothing's running (no line over the input box, none under Running), both under Past, the latest to end first, no Stop",
    { stopped, ended },
  );
  // How it was left (Running and Past open) stays as a page is opened and its crumb takes it back.
  await page.locator(`.side-body .running-row[data-running="work:${agent}"]`).click();
  await page.locator(".side-body .sub-bar > .crumb").click();
  const kept = await page.evaluate(() => [...document.querySelectorAll(".side-body .running-part > .kanban-heading")].map((h) => h.getAttribute("aria-expanded")));
  check(JSON.stringify(kept) === JSON.stringify(["true", "true"]), "how the list was left (Running and Past open) stays as a page is opened and its crumb takes it back", kept);

  // ---- the New tab offers Running; one open already, it shows, and the new tab goes
  await page.click('.side-tabs button[aria-label="New tab"]');
  const offer = page.locator(".side-new-option", { hasText: "Background" });
  await offer.waitFor();
  check((await offer.locator(".count").count()) === 0, "with nothing running, no number after the New tab's Background");
  await offer.click();
  check((await until(litTab, 3000)) === "running", "picked in a New tab with one open: that one's lit");
  check(JSON.stringify(await page.locator(".side-tabs .side-tab .label").allInnerTexts()) === JSON.stringify(["Background"]) && (await page.locator(".side-body .running-page").count()) === 1, "the New tab's Background, with one open: it shows, on its list, and the new tab goes", await page.locator(".side-tabs .side-tab .label").allInnerTexts());

  // ---- a short command: the whole command after a prompt (the user's call, Dec 22), what it printed, Done icon; its box only
  // as tall as those lines
  await ask(tool("bash", { command: "echo short-one", run_in_background: true }));
  // It ends at once: its report starts the chat's next turn, after the reply that started it.
  await until(async () => !(await replying()) && saved().messages.some((m) => m.role === "user" && m.text?.startsWith('[agent report] Background command "echo short-one"')), 8000);
  await until(async () => !(await replying()), 15000);
  const short = saved().messages.flatMap((m) => m.parts ?? []).filter((p) => p.type === "tool-bash" && p.input?.command === "echo short-one").at(-1)?.output?.id;
  await until(async () => (await page.evaluate(({ chat, id }) => window.api.getState().then((s) => s.work[chat]?.find((w) => w.id === id)?.endedAt != null), { chat: CHAT, id: short })), 6000);
  await chatPane.locator(`.tool-call[data-work="${short}"] .tool-call-head`).click();
  const shortScreen = await until(async () => {
    const text = await screen();
    return text.includes("short-one\n") && text;
  }, 6000);
  const shortPage = await page.evaluate((terminal) => ({
    rows: document.querySelectorAll(`${terminal} .xterm-rows > div`).length,
    head: document.querySelector(".side-body .running-item .run-head")?.innerText ?? "",
  }), terminal);
  check(
    !!shortScreen && shortScreen.trimStart().startsWith("$ echo short-one\nshort-one") && shortPage.rows <= 3 && !shortPage.head.includes("Done") && await head.getByRole("img", { name: "Done" }).isVisible(),
    "a short command's page: the whole command after a prompt, all its output, Done icon; its box only as tall as its lines (3 rows at most)",
    { shortScreen, ...shortPage },
  );
  await page.locator(".side-body .sub-bar > .crumb").click();

  // ---- check_background's line opens to its output
  await ask(tool("check_background", { id: command }));
  const checked = lastReply().locator(".tool-call").last();
  await checked.locator(".tool-call-head").click();
  const checkedOutput = await checked.locator(".tool-call-body").innerText().catch(() => "");
  check(checkedOutput.includes("tick-1"), "check_background's line opens to the command's output", checkedOutput.slice(0, 200));

  // ---- a background agent its reply waits on: its line opens its page too, its steps and report, but it's not listed
  await ask(tool("start_background_agent", { title: "Read the readme", prompt: view("README.md"), wait: true }));
  await chatPane.locator(".tool-call[data-work]", { hasText: "Background agent: Read the readme" }).locator(".tool-call-head").click();
  const waited = await until(async () => {
    const text = await page.locator(".side-body .running-item .run-view").innerText().catch(() => "");
    return text.includes("hello world") && (await head.getByRole("img", { name: "Done" }).isVisible()) && text;
  }, 8000);
  check(!!waited, "a background agent its reply waited on: its line opens its page, Done icon, its steps and report", waited && waited.slice(0, 300));
  await page.locator(".side-body .sub-bar > .crumb").click();
  if ((await pastOpen()) === "false") await pastFold.click();
  const pastAll = await cards("Past");
  check(pastAll.length === 3 && !pastAll.some((c) => c.label === "Read the readme"), "but it isn't listed (the two commands and the background agent are): a call its reply waited on is in the chat already", pastAll);

  // ---- a reply that runs out of steps (6 here): Resume in the composer, which goes on with it to its end
  await ask(Array.from({ length: 9 }, () => view("README.md")).join("\n"), 60000);
  const cut = saved().messages.at(-1);
  const resume = page.locator(`.thread[data-chat="${CHAT}"] .thread-composer .send[aria-label="Resume"]`);
  const offered = await until(() => resume.count(), 5000);
  const line = await chatPane.locator(".ran-out .tool-call-title").innerText().catch(() => null);
  check(cut.ranOut === true && !cut.finished && !!offered && line === "Ran out of steps", "a reply out of steps offers Resume in the composer", { ranOut: cut.ranOut, finished: cut.finished, line });
  check(await chatPane.locator(".ran-out .lucide-circle-pause").count() === 1, "the step limit retains its pause icon");
  await resume.click();
  const done = await until(async () => {
    const last = saved().messages.at(-1);
    return !(await replying()) && last.role === "assistant" && last.finished === true && last;
  }, 30000);
  const calls = done ? done.parts.filter((p) => p.type === "tool-str_replace_based_edit_tool").length : 0;
  // Saved, the page shows it once the app's told it (a moment later, on a busy computer).
  await until(async () => (await resume.count()) === 0 && (await chatPane.locator(".ran-out").count()) === 0, 5000);
  check(!!done && calls === 9 && (await resume.count()) === 0 && (await chatPane.locator(".ran-out").count()) === 0, "Resume: it goes on from where it stopped, to its end (all 9 calls), and Resume and its line go", { calls, ranOut: done?.ranOut });

  // ---- PR bots reviewing its pull request, in the same line as its background agents and commands, which opens the Background tab
  // on them under Running, with the others, in view
  await page.evaluate(() => window.api.addRepoReviewer({ projectId: "p-demo", name: "Code quality", instructions: "Check the code quality." }));
  // A pull request the mock reviews a minute late, so its review's still going while it's looked at.
  fs.writeFileSync(path.join(REPO, "notes.md"), "Notes: review slowly\n");
  for (const args of [["add", "."], ["commit", "-qm", "Write the notes"], ["push", "-q", "origin", "work"]]) execFileSync("git", args, { cwd: REPO, env });
  github.open({ number: 1, title: "Write the notes", branch: "work" });
  const says = (text) => until(async () => ((await stripSays().catch(() => null)) === text ? text : null), 20000);
  const oneBot = await says("1 PR bot running");
  check(!(await replying()) && await until(busy), "a PR bot reviewing alone keeps the task working");
  const botLine = await strip.evaluate((s) => ({ lines: s.querySelectorAll(".tool-call-head").length, link: !!s.querySelector("button.running-line > .lucide-layers") }));
  check(!!oneBot && botLine.lines === 1 && botLine.link, "a PR bot reviewing: the Background link, 1 PR bot running, with its static Layers icon", { said: await stripSays(), botLine });
  await ask(tool("bash", { command: "sleep 60.4474", run_in_background: true }));
  const twoKinds = await says("1 command and 1 PR bot running");
  await ask(tool("start_background_agent", { title: "Look again", prompt: tool("bash", { command: "sleep 60.4475" }) }));
  const threeKinds = await says("1 background agent, 1 command and 1 PR bot running");
  check(!!twoKinds && !!threeKinds, "with a command, then a background agent, beside it: one line, 1 command and 1 PR bot running, then 1 background agent, 1 command and 1 PR bot running", await stripSays());
  await strip.locator(".running-line").click();
  await page.locator('.side-tab.selected[data-side-tab="running"]').waitFor({ timeout: 5000 });
  const botShown = await until(async () => {
    const got = await page.evaluate(() => {
      const list = document.querySelector(".side-body .running-page");
      const part = document.querySelector('.side-body .running-part[data-part="Running"]');
      const rows = part ? [...part.querySelectorAll('.running-row[data-running^="run:"]')] : [];
      if (!list || rows.length !== 1) return null;
      const [shown, row] = [list.getBoundingClientRect(), rows[0].getBoundingClientRect()];
      return { count: part.querySelector(".kanban-count")?.textContent, label: rows[0].querySelector(".label")?.textContent, verdict: rows[0].querySelector(".reviewer-icon")?.dataset.verdict, inView: row.top >= shown.top && row.bottom <= shown.bottom };
    });
    return got?.verdict === "running" && got;
  }, 5000);
  check(botShown?.count === "3" && botShown.label === "Code quality" && botShown.inView, "the line clicked: the Background tab, the PR bot reviewing under Running with the agent and command (its name alone, its magnifier turning), in view", botShown);

  // ---- its Stop, as an agent's and a command's (Andrew's call, Dec 29): canceled, by you, and gone from Running; its page says so,
  // and its Jump to PR bot opens its bot's page
  const review = page.locator('.side-body .running-row[data-running^="run:"]');
  await page.locator('.side-body .running-part[data-part="Running"] .running-row[data-running^="run:"]').getByRole("button", { name: "Stop" }).click();
  const readRun = () => JSON.parse(fs.readFileSync(path.join(DATA, "review-runs.json"), "utf8"))[0];
  const byYou = await until(() => readRun().review.state === "canceled" && readRun(), 10000);
  const leftRunning = await until(async () => (await page.locator('.side-body .running-part[data-part="Running"] .running-row[data-running^="run:"]').count()) === 0, 5000);
  check(byYou?.review.by === "you" && byYou.ended > byYou.at && Date.now() - byYou.ended < 15_000 && !byYou.comment && !!leftRunning, "Stop on a PR bot's review: canceled by you, nothing commented, no longer under Running", readRun());
  const pastHead = page.locator('.side-body .running-part[data-part="Past"] > .kanban-heading');
  if ((await pastHead.getAttribute("aria-expanded")) === "false") await pastHead.click();
  await review.click();
  const stoppedPage = page.locator(".side-body .running-item");
  await stoppedPage.getByText("Canceled by you").waitFor({ timeout: 5000 });
  await stoppedPage.getByRole("button", { name: "Jump to PR bot" }).click();
  await page.locator(".bot-page").waitFor({ timeout: 5000 });
  const jumped = { page: await page.locator(".bot-page .page-title .bar-title").textContent(), row: await until(async () => (await page.locator(`.bot-page .running-row[data-running="run:${byYou?.id}"]`).count()) === 1, 5000) };
  check(jumped.page === "Code quality" && !!jumped.row, "its page says Canceled by you; its Jump to PR bot opens its bot's page, on its Runs, that review in them", jumped);

  // ---- a review that passes with a warning (the user's call, Dec 31): its magnifier with a "!" in --warning, named Warning, on its
  // bot's Runs beside the word Warning and what it warns of, and in its session's Background tab at its row's end
  fs.writeFileSync(path.join(REPO, "notes.md"), "Notes: worth a look\n");
  for (const args of [["add", "."], ["commit", "-qm", "Tidy the notes"], ["push", "-q", "origin", "work"]]) execFileSync("git", args, { cwd: REPO, env });
  const warnedSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO, env }).toString().trim();
  const runsNow = () => JSON.parse(fs.readFileSync(path.join(DATA, "review-runs.json"), "utf8"));
  const warnedRun = await until(() => runsNow().find((r) => r.commit.sha === warnedSha && r.review.state === "warned"), 30000);
  const looksOf = (row) =>
    row.evaluate((r) => {
      const probe = document.createElement("span");
      probe.style.color = "var(--warning)";
      document.body.append(probe);
      const warning = getComputedStyle(probe).color;
      probe.remove();
      const icon = r.querySelector(".reviewer-icon");
      return { verdict: icon?.dataset.verdict ?? null, name: icon?.getAttribute("aria-label") ?? null, colored: !!icon && getComputedStyle(icon).color === warning, mark: !!icon?.querySelector("svg.lucide-search-alert"), word: r.querySelector(".running-verdict > .label")?.textContent ?? null, found: r.querySelector(".running-result")?.textContent ?? null, last: r.lastElementChild === icon };
    });
  const onItsRuns = page.locator(`.bot-page .running-row[data-running="run:${warnedRun?.id}"]`);
  await onItsRuns.waitFor({ timeout: 10000 });
  // Its row, there while it ran, drawn as ended a moment after its file says so: how it looks once it is (Reviewing till then).
  let warnedOnRuns = null;
  await until(async () => (warnedOnRuns = await looksOf(onItsRuns)).verdict !== "running", 5000);
  check(
    !!warnedRun && warnedRun.review.summary === "It works, but no test covers it" && JSON.stringify(warnedOnRuns) === JSON.stringify({ verdict: "warned", name: "Warning", colored: true, mark: true, word: "Warning", found: "It works, but no test covers it", last: false }),
    "a review that passes with a warning: on its bot's Runs, its magnifier with a !, in --warning, beside the word Warning and what it warns of",
    { warnedRun, warnedOnRuns },
  );
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
  await page.keyboard.press("Meta+ArrowLeft");
  const inBackground = page.locator(`.side-body .running-row[data-running="run:${warnedRun?.id}"]`);
  await page.locator(`.thread[data-chat="${CHAT}"]`).waitFor({ timeout: 5000 });
  // Its column as it was left, on the canceled review's page: back to its list.
  const toList = page.locator(".side-body .running-item .sub-bar > .crumb").first();
  if (await toList.isVisible().catch(() => false)) await toList.click();
  if ((await pastHead.getAttribute("aria-expanded").catch(() => null)) === "false") await pastHead.click();
  await inBackground.waitFor({ timeout: 10000 });
  let warnedInBackground = null;
  await until(async () => (warnedInBackground = await looksOf(inBackground)).verdict !== "running", 5000);
  check(
    warnedInBackground.verdict === "warned" && warnedInBackground.name === "Warning" && warnedInBackground.colored && warnedInBackground.mark && warnedInBackground.last,
    "and in its session's Background tab, the same magnifier, named Warning, at its row's end, as every status there is",
    warnedInBackground,
  );
  // Its page: its Verdict says Warning, the same magnifier beside it, then what it warns of and what it said.
  await inBackground.click();
  const warnedVerdict = page.locator('.side-body .running-item .review-verdict[data-verdict="warned"]');
  await warnedVerdict.waitFor({ timeout: 10000 });
  const verdictSays = await warnedVerdict.evaluate((v) => ({ outcome: v.querySelector(".review-verdict-outcome")?.textContent ?? null, icon: v.querySelector(".review-verdict-outcome .reviewer-icon")?.dataset.verdict ?? null, said: v.querySelector(".review-verdict-said")?.textContent ?? null, critique: v.textContent.includes("Add a test before it's merged.") }));
  check(JSON.stringify(verdictSays) === JSON.stringify({ outcome: "Warning", icon: "warned", said: "It works, but no test covers it", critique: true }), "its page's Verdict: Warning, its magnifier beside it, then what it warns of", verdictSays);

  await app.close();
  // Its own commands' (their numbers no one else's), so a failure here leaves none running; no one else's.
  for (const mark of ["sleep 60.4471", "sleep 60.4472", "sleep 60.4473", "sleep 60.4474", "sleep 60.4475"]) {
    try {
      execFileSync("pkill", ["-f", mark]);
    } catch {
      // none
    }
  }
  console.log(failures ? `\n${failures} FAILED` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
