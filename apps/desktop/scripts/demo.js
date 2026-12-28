// The built app on sample data, to click through: a team of four on two projects, their sessions (three of yours with triggers, one of
// which has started agents), and three PR bots, the team's, with what they said of its pull requests. Its data is scratch, its team the checks' stand-in for Void's cloud
// (e2e/fakes/cloud.js), and its replies are the mock AI's: nothing real is read, sent or changed. It runs beside an installed Void.
// Usage: pnpm --filter @void/desktop build, then node scripts/demo.js   (quit the app to end it)
const path = require("node:path");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { fakeCloud } = require("../e2e/fakes/cloud");
const { fakeGitHub } = require("../e2e/fakes/github");

const APP = path.join(__dirname, "..");
const { _electron: electron } = require("playwright-core");
const ELECTRON = require("electron");
const { TMP } = require("../e2e/lib/scratch");

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ago = (minutes) => Date.now() - minutes * MINUTE;
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ME, TEAM, SHOP, MOBILE] = [id(1), id(100), id(150), id(151)];

/** Teammates, each with their sessions: [title, status, minutes ago, project, pull request]. */
const TEAMMATES = [
  [id(10), "Ana Lopez", [
    ["Dark mode for the store", "working", 3, SHOP],
    ["Fix the sitemap", "in_pr", 25, SHOP, 41],
    ["Compress hero images", "ready", 90, SHOP],
    ["Wishlist sharing", "working", 140, MOBILE],
    ["Store pickup", "done", 1300, SHOP, 36],
    ["Product page copy", "ready", 2900, SHOP],
  ]],
  [id(11), "Priya Shah", [
    ["Coupon codes", "needs_you", 12, SHOP],
    ["Order history page", "in_pr", 48, SHOP, 40],
    ["Address autocomplete", "ready", 260, SHOP],
    ["Push notifications", "working", 7, MOBILE],
  ]],
  [id(12), "Sam Rivera", [
    ["Load test checkout", "working", 9, SHOP],
    ["Rate limit the API", "in_pr", 75, SHOP, 38],
    ["Rotate API keys", "done", 1500, SHOP, 35],
  ]],
];

/** Yours: [title, minutes ago, its worktree's branch, how it ended, its group]. */
const GROUPS = [{ id: randomUUID(), name: "Checkout", color: "purple" }, { id: randomUUID(), name: "Bugs", color: "red" }];
const MINE = [
  ["Add gift cards", 4, "gift-cards", "working", 0],
  ["Round totals to cents", 22, "round-totals", "new", 1],
  ["Email receipts", 65, "email-receipts", "asking"],
  ["Cache product images", 180, "cache-images"],
  ["Speed up search", 420, "speed-up-search"],
  ["Translate the footer", 1100, null],
  ["Retry failed payments", 1600, null],
  ["Tidy the cart page", 3100, null],
];

const RUN_AT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** A weekday morning, `n` of them back from today's (or the last there was). */
function morning(n, hour = 9) {
  const at = new Date();
  at.setHours(hour, 0, 0, 0);
  if (at.getTime() > Date.now()) at.setDate(at.getDate() - 1);
  for (let left = n; ; at.setDate(at.getDate() - 1)) {
    if (at.getDay() % 6 === 0) continue;
    if (left-- === 0) return at.getTime();
  }
}

const monday = [0, 1, 2, 3, 4].map((n) => morning(n, 8)).find((at) => new Date(at).getDay() === 1);
/** On the hour, `n` hours back from this one. */
const hour = (n) => new Date().setMinutes(0, 0, 0) - n * 60 * MINUTE;

// The same each time, as their faces' colors go by them.
const [SUMMARY, TRIAGE, DEPS] = ["a4f7736c-4f7e-4c27-b8a3-a20b172cff0c", "7ab7a231-f24f-456c-ad3e-825b6c086a40", "a3004b99-6efa-4638-b3cf-0d7121429a25"];
const [QUALITY, SECURITY, DOCS] = ["d1aaf55a-e731-4de3-b898-74525b46ba4d", "a007a31a-db4e-43c9-8249-60b856beec4d", "b0c4e8ab-55cd-4fdd-9b0e-0c7c1b1d9a55"];
const weekdays = { every: "week", interval: 1, minute: 0, hour: 9, days: [1, 2, 3, 4, 5], date: 1 };
const hourly = { ...weekdays, every: "hour" };
// Next due when its schedule says (the built app's own reckoning), so its menu says the same.
const { nextRun } = require("../dist/shared/schedule.js");
const every = (schedule) => ({ id: randomUUID(), kind: "schedule", schedule, nextAt: nextRun(schedule, Date.now()) });
/** Your sessions with triggers: its name, branch, whether you've seen its last run, triggers, what it was asked first, and its runs: [when, what it said]. */
const TRIGGERED = [
  {
    id: SUMMARY, title: "Morning summary", branch: "morning-summary", how: "new", triggers: [every(weekdays)],
    asked: "Each weekday, read what merged into main since your last run, and every open pull request.\n\nWrite a short summary for the team: what shipped, what’s waiting on a review and on whom, and anything that’s been stuck for more than two days. Keep it under ten lines.",
    runs: [
      [morning(2), "**Shipped:** store pickup (#36) and rotated API keys (#35).\n\n**Waiting on review:** nothing.\n\n**Stuck:** nothing."],
      [morning(1), "**Shipped:** cached product images (#37). The product page loads about a second faster.\n\n**Waiting on review:** the rate limit (#38), on Priya.\n\n**Stuck:** nothing."],
      [morning(0), "**Shipped:** nothing merged since yesterday.\n\n**Waiting on review:**\n- Order history page (#40), on Sam. Code quality found a repeated date helper.\n- Fix the sitemap (#41), on you.\n\n**Stuck:** the rate limit (#38) has waited two days. Security found that its new endpoint has no auth check."],
    ],
  },
  {
    id: TRIAGE, title: "Bug triage", branch: "bug-triage", how: null, triggers: [every(hourly), { id: randomUUID(), kind: "pull_request", rule: { types: ["opened"], branches: ["main"], paths: ["src/checkout/**"] }, since: Date.now(), text: "If this fixes a bug you’re on, stop work on it and close its session." }],
    asked: "Look for new bugs in our GitHub issues. Start an agent for each: find the code it’s in, reproduce it, and if the fix is small, open a pull request.\n\nIf it isn’t, write up the cause and where to look, and ask who should take it.",
    runs: [
      [hour(25), "One new issue: order emails are sent twice when a payment is retried. I started an agent to fix it."],
      [hour(1), "Two new issues, and I started an agent for each: the wrong tax for Oregon, and checkout spinning on Safari."],
      [hour(0), "No new issues. Checkout spins on Safari is reproduced and being fixed. Wrong tax for Oregon needs an answer from you."],
    ],
  },
  {
    id: DEPS, title: "Dependency updates", branch: "dependency-updates", how: null, triggers: [every({ ...weekdays, days: [1], hour: 8 })],
    asked: "Update dependencies one at a time, oldest first. Run the tests after each. Open one pull request with everything that passed, and list what you left out and why.",
    runs: [
      [monday - 7 * DAY, "Updated 6 packages, and the tests pass. I left out React 20: its types break our forms."],
      [monday, "Updated 4 packages, and the tests pass. React 20 still breaks our forms, so I left it out again."],
    ],
  },
];

const anyPr = { types: ["opened", "synchronize", "ready_for_review", "reopened"], branches: [] };
/** The team's PR bots: what each checks, which pull requests, and what it's learned. */
const PR_BOTS = [
  { id: QUALITY, name: "Code quality", trigger: { ...anyPr, branches: ["main"] }, instructions: "Check that the code is as simple as it can be: no duplicated logic, dead code, needless abstraction or complexity. Fail on anything a reader would have to work to follow.", learned: ["Dates are formatted with the helpers in src/dates.ts, never by hand.", "Generated files under src/api/ aren’t written by people. Don’t review them.", "Money is in cents everywhere but the cart’s total."] },
  { id: SECURITY, name: "Security", trigger: anyPr, instructions: "Check for secrets or keys committed, user input reaching a query, command or path unchecked, new endpoints without an auth check, and dependencies added with known vulnerabilities. Fail on anything that could expose data or credentials.", learned: ["Every route under /admin is behind requireStaff in the router, so one with no check of its own is fine."] },
  { id: DOCS, name: "Docs", trigger: { types: ["opened", "ready_for_review"], branches: ["main"], paths: ["docs/**", "README.md"] }, instructions: "Check that every change people will notice is documented: the README, docs and changelog updated.", learned: [] },
];
/** Their reviews: the bot, the pull request, how it came out, what it said, how many minutes ago, and the teammate whose computer ran it (none, yours). */
const REVIEWS = [
  [QUALITY, 38, "passed", "The limit is set in one place, and nothing’s repeated", 1620, 12],
  [SECURITY, 38, "failed", "The new /limits endpoint has no auth check", 1615, 12],
  [QUALITY, 40, "failed", "Its date formatting repeats src/dates.ts", 1200, 11],
  [SECURITY, 40, "passed", "Nothing new is exposed", 1190, 11],
  [QUALITY, 42, "canceled", "", 60, null],
  [QUALITY, 42, "failed", "total() rounds twice", 52, null],
  [SECURITY, 42, "passed", "Nothing new is exposed", 50, null],
  [QUALITY, 41, "passed", "Small and clear", 24, 10],
  [QUALITY, 42, "passed", "Rounds once, where it’s shown", 18, null],
];
/** The agents Add gift cards has started, under it: [title, minutes ago, its branch, how it ended]. */
const HELPERS = [
  ["Add a balance page", 3, "gift-balance", "new"],
  ["Write the gift card emails", 2, "gift-emails", null],
];
/** The agents Bug triage has started, under its session: [title, when, its branch, how it ended]. */
const STARTED = [
  ["Checkout spins on Safari", hour(1) + 2 * MINUTE, "checkout-safari", "working"],
  ["Wrong tax for Oregon", hour(1) + MINUTE, "oregon-tax", "asking"],
  ["Order emails sent twice", hour(25) + MINUTE, "order-emails", null],
];

const PRS = [
  [43, "Update 4 packages", "OPEN", "dependency-updates", 15],
  [42, "Round totals to cents", "OPEN", "round-totals", 20],
  [41, "Fix the sitemap", "OPEN", "fix-sitemap", 25],
  [40, "Order history page", "OPEN", "order-history", 48],
  [38, "Rate limit the API", "OPEN", "rate-limit", 75],
  [37, "Cache product images", "MERGED", "cache-images", 170],
  [36, "Store pickup", "MERGED", "store-pickup", 1300],
  [35, "Rotate API keys", "MERGED", "rotate-keys", 1500],
  [34, "Send each order email once", "MERGED", "order-emails", 1380],
];
const prUrl = (n) => `https://github.com/acme/shop/pull/${n}`;

const reply = (said, asking) => {
  const parts = [{ type: "step-start" }, { type: "text", text: said }];
  if (asking) parts.push({ type: "tool-ask_user_text", toolCallId: randomUUID(), state: "output-available", input: { question: asking }, output: {} });
  return { id: randomUUID(), role: "assistant", text: said, parts, finished: true };
};

/** The sample data, in `work` (emptied first): its folders, the team's cloud, and the env the app runs in. */
async function seed(work) {
  const [data, bin, main] = ["data", "bin", "shop"].map((name) => path.join(work, name));
  fs.rmSync(work, { recursive: true, force: true });
  for (const dir of [path.join(data, "threads"), bin, main, path.join(work, "home")]) fs.mkdirSync(dir, { recursive: true });
  const env = { ...process.env, HOME: path.join(work, "home"), GIT_AUTHOR_NAME: "Andrew", GIT_AUTHOR_EMAIL: "andrew@example.com", GIT_COMMITTER_NAME: "Andrew", GIT_COMMITTER_EMAIL: "andrew@example.com" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const write = (root, file, text) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  write(main, "README.md", "# Shop\n\nA small storefront.\n");
  write(main, "src/cart.ts", "export function total(items: { price: number }[]) {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n");
  const packages = (minor) => `${JSON.stringify({ name: "shop", dependencies: Object.fromEntries(["express", "stripe", "vite", "zod"].map((name, i) => [name, `${i + 3}.${minor + i}.0`])) }, null, 2)}\n`;
  write(main, "package.json", packages(1));
  git(main, "init", "-qb", "main");
  git(main, "add", ".");
  git(main, "commit", "-qm", "init");
  const github = fakeGitHub(work, "acme/shop");
  env.GIT_SSH_COMMAND = github.env.GIT_SSH_COMMAND;
  git(main, "remote", "add", "origin", github.remote);
  git(main, "push", "-q", "origin", "main");
  const threads = {};
  const thread = (title, at, how, extra = {}) => {
    const chat = randomUUID();
    threads[title] = chat;
    const asked = { id: randomUUID(), role: "user", text: title, createdAt: at };
    const said = how === "asking" ? reply("I found the cause, and there are two ways to fix it.", "Which one do you want?") : reply("Done. The tests pass.");
    const seen = how === "new" ? at : Date.now();
    const saved = { id: chat, projectId: "shop", teamId: TEAM, title, worktreePath: null, worktreeLabel: "", createdAt: at, updatedAt: at, finishedAt: at + MINUTE, seenAt: seen, model: "claude-opus-5-5", autoApprove: true, visibility: "shared", creator: { id: ME, name: "Andrew" }, messages: [asked, { ...said, createdAt: at + 1000 }], ...extra };
    fs.writeFileSync(path.join(data, "threads", `${chat}.json`), JSON.stringify(saved));
    return chat;
  };
  // Where the app makes its own worktrees, so these are taken for its own: archived, a session's goes with it.
  const treeAt = (branch) => {
    const tree = path.join(work, "home", ".void", "worktrees", "shop", branch);
    git(main, "worktree", "add", "-q", "-b", branch, tree);
    return { worktreePath: tree, worktreeLabel: branch };
  };
  MINE.forEach(([title, minutes, branch, how, group], i) => {
    if (!branch) return thread(title, ago(minutes), how);
    const place = treeAt(branch);
    if (i < 3) write(place.worktreePath, "src/cart.ts", `export function total(items: { price: number }[]) {\n  const sum = items.reduce((all, item) => all + item.price, 0);\n${"  // …\n".repeat(4 + i * 9)}  return Math.round(sum * 100) / 100;\n}\n`);
    return thread(title, ago(minutes), how, { ...place, ...(GROUPS[group] && { labelId: GROUPS[group].id }) });
  });
  const branches = {};
  const parent = JSON.parse(fs.readFileSync(path.join(data, "threads", `${threads["Add gift cards"]}.json`), "utf8"));
  for (const [title, minutes, branch, ended] of HELPERS) {
    const own = treeAt(branch);
    branches[own.worktreePath] = parent.worktreePath;
    write(own.worktreePath, `src/${branch}.ts`, `export const name = "${title}";\n${"// …\n".repeat(6 * minutes)}`);
    thread(title, ago(minutes), ended, { parentId: parent.id, ...own });
  }
  for (const { id: chatId, title: name, branch, how, triggers, asked: instructions, runs } of TRIGGERED) {
    const place = treeAt(branch);
    if (chatId === DEPS) write(place.worktreePath, "package.json", packages(2));
    const at = runs.at(-1)[0];
    // Its instructions, its first message; from then on, each run says it's time (shared/triggers.ts NEXT_RUN).
    const asked = (ran, i) => (i === 0 ? { text: instructions } : { title: RUN_AT.format(ran), text: "It’s time for your next run.", app: true });
    const messages = runs.flatMap(([ran, said], i) => [{ id: randomUUID(), role: "user", ...asked(ran, i), createdAt: ran }, { ...reply(said), createdAt: ran + MINUTE }]);
    const chat = thread(name, runs[0][0], how, { triggers, visibility: "shared", ...place, ...(chatId === TRIAGE && { labelId: GROUPS[1].id }), updatedAt: at, finishedAt: at + MINUTE, seenAt: how === "new" ? at : Date.now(), messages });
    if (chatId !== TRIAGE) continue;
    for (const [title, started, on, ended] of STARTED) {
      const own = treeAt(on);
      branches[own.worktreePath] = place.worktreePath;
      thread(title, started, ended, { parentId: chat, ...own });
    }
  }

  // Its pull requests, each on its branch at a commit of its own (a teammate's too), which the bots reviewed.
  const heads = {};
  for (const [number, title, state, branch, minutes] of PRS) {
    const mine = git(main, "branch", "--list", branch) !== "";
    if (!mine) git(main, "branch", branch, "main");
    const tree = git(main, "rev-parse", "main^{tree}");
    const commit = git(main, "commit-tree", tree, "-p", "main", "-m", title);
    git(main, "push", "-q", "origin", `${commit}:refs/heads/${branch}`);
    heads[number] = commit;
    const at = Date.now() + 5000 - minutes;
    github.open({ number, title, branch, state, at, ...(state === "MERGED" && { mergedAt: new Date(at).toISOString() }) });
    if (!mine) git(main, "branch", "-D", branch);
  }
  const prOf = (number) => ({ number, title: PRS.find(([n]) => n === number)[1], url: prUrl(number) });
  const reviews = REVIEWS.map(([bot, number, status, summary, minutes, by], i) => ({ id: id(900 + i), bot, number, status, summary, minutes, by, sha: git(main, "commit-tree", "main^{tree}", "-p", "main", "-m", `${bot} ${i}`) }));
  for (const { bot, number, status, summary, minutes, sha } of reviews) {
    // One comment to a bot and pull request: its latest's.
    if (!summary || reviews.some((r) => r.bot === bot && r.number === number && r.minutes < minutes)) continue;
    const { name } = PR_BOTS.find((b) => b.id === bot);
    github.comment({ id: 9100 + minutes, pr: number, by: "voideditor", body: `**${name}** · ${status === "passed" ? "Passed" : "Failed"} · ${sha.slice(0, 7)}\n\n${summary}.\n\n*PR bot in [Void](https://voideditor.com)*`, at: new Date(ago(minutes)).toISOString() });
  }

  const json = (name, value) => fs.writeFileSync(path.join(data, `${name}.json`), JSON.stringify(value));
  json("projects", [{ id: "shop", name: "shop", path: main, teams: [TEAM] }, { id: "mobile", name: "mobile", detachedRepo: "github.com/acme/mobile", teams: [TEAM] }]);
  json("team", { current: TEAM });
  // As this version saves it: none of an older one's chats to link or to mark seen (main/linkTabs.ts).
  json("sidebar", { projects: ["shop", "mobile"], worktrees: {}, agentTabs: {}, archivedWorktrees: [], branches, linkedTabs: true, seenByTab: true });
  json("labels", GROUPS);
  json("review-runs", reviews.filter((r) => r.by === null).map(({ id: run, bot, number, status, summary, minutes, sha }) => {
    const { name, instructions } = PR_BOTS.find((b) => b.id === bot);
    const comment = summary && { comment: { id: 9100 + minutes, url: `${prUrl(number)}#issuecomment-${9100 + minutes}`, as: "app" } };
    return { id: run, reviewerId: bot, reviewer: name, projectId: "shop", task: path.join(work, "home", ".void", "worktrees", "shop", "round-totals"), pr: prOf(number), commit: { sha, subject: "Round totals to cents" }, instructions, review: { state: status, ...(summary && { summary }) }, ...comment, at: ago(minutes), chat: randomUUID() };
  }));
  // Every one there as it opens has been seen: none's new to the bots.
  json("pull-requests", { since: Date.now(), prs: Object.fromEntries(PRS.map(([number, , state]) => [prUrl(number), { sha: heads[number], draft: false, open: state === "OPEN" }])) });
  json("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
  json("chat-settings", { autoApprove: true });
  const models = path.join(work, "models.json");
  const opus = { name: "Claude Opus 5.5", tool_call: true, reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }] };
  fs.writeFileSync(models, JSON.stringify({ anthropic: { id: "anthropic", name: "Anthropic", env: ["ANTHROPIC_API_KEY"], npm: "@ai-sdk/anthropic", models: { "claude-opus-5-5": opus } } }));

  const stamp = (minutes) => new Date(ago(minutes)).toISOString();
  // Teammates' sessions, each with what was asked and the answer (an unfinished one's still coming).
  const sessions = TEAMMATES.flatMap(([user, , theirs]) => theirs.map(([title, status, minutes, project, pr]) => ({ user, title, status, minutes, project, pr, task: (threads[title] = randomUUID()) })));
  const said = (s, role, seq, text) => ({ id: randomUUID(), chat_id: s.task, seq, role, parts: [{ type: "text", text }], done: s.status !== "working" || role === "user", sender_id: role === "user" ? s.user : null, created_at: stamp(s.minutes) });
  const cloud = await fakeCloud({
    profiles: [{ id: ME, display_name: "Andrew", email: "andrew@example.com" }, ...TEAMMATES.map(([user, display_name]) => ({ id: user, display_name }))],
    orgs: [{ id: TEAM, name: "Acme" }],
    org_members: [{ org_id: TEAM, user_id: ME, role: "owner" }, ...TEAMMATES.map(([user]) => ({ org_id: TEAM, user_id: user, role: "member" }))],
    projects: [{ id: SHOP, org_id: TEAM, repo: "github.com/acme/shop", name: "shop", removed_at: null }, { id: MOBILE, org_id: TEAM, repo: "github.com/acme/mobile", name: "mobile", removed_at: null }],
    tasks: sessions.map(({ user, title, status, minutes, project, pr, task }) => ({ id: task, org_id: TEAM, project_id: project, creator_id: user, title, status, device_id: randomUUID(), deleted_at: null, rank: null, pr_url: pr ? prUrl(pr) : null, pr_number: pr ?? null, created_at: stamp(minutes), updated_at: stamp(minutes) })),
    task_chats: sessions.map((s) => ({ id: s.task, task_id: s.task, kind: "main", ordinal: 0, title: s.title, branch: null, conversation_id: null })),
    messages: sessions.flatMap((s) => [said(s, "user", 0, s.title), said(s, "assistant", 1, s.status === "working" ? "Looking at how it works now." : s.pr ? `Done, in #${s.pr}. The tests pass.` : "Done. The tests pass.")]),
    pr_bots: PR_BOTS.map(({ id: bot, name, trigger, instructions }, i) => ({ id: bot, org_id: TEAM, project_id: SHOP, name, color: ["blue", "red", "green"][i], system_prompt: instructions, enabled: true, trigger, model: "claude-opus-5-5", created_at: stamp(5000 - i) })),
    pr_bot_learnings: PR_BOTS.flatMap(({ id: bot, learned }) => learned.map((content, i) => ({ id: randomUUID(), bot_id: bot, org_id: TEAM, project_id: SHOP, content, created_at: stamp(3000 - i), updated_at: stamp(3000 - i) }))),
    pr_bot_reviews: reviews.map(({ id: review, bot, number, status, summary, minutes, by, sha }) => ({
      id: review, bot_id: bot, project_id: SHOP, org_id: TEAM, reviewer: by === null ? ME : id(by), pr_number: number, pr_title: prOf(number).title, pr_url: prUrl(number), head_sha: sha, status, summary,
      comment_id: summary ? 9100 + minutes : null, comment_url: summary ? `${prUrl(number)}#issuecomment-${9100 + minutes}` : null, created_at: stamp(minutes), finished_at: stamp(minutes - 1),
    })),
  }, { gitHubApp: true });
  cloud.signIn(data, ME);
  const appEnv = { ...env, PATH: `${github.bin}:${bin}:${process.env.PATH}`, VOID_DATA_DIR: data, VOID_MODELS_PATH: models, VOID_PLUGIN_HOME: path.join(work, "home"), VOID_SUPABASE_URL: cloud.url, VOID_SUPABASE_KEY: "fake-publishable-key" };
  return { cloud, github, threads, env: appEnv, data, main, git };
}

/** The app on it, its sessions at work given something to be at. */
async function launch(world, { hidden = false } = {}) {
  const app = await electron.launch({ executablePath: ELECTRON, args: [APP, "--mock-ai", ...(hidden ? ["--hidden"] : [])], env: world.env, timeout: 30_000 });
  const page = await app.firstWindow();
  await page.emulateMedia({ colorScheme: null });
  await app.evaluate(({ BrowserWindow, shell }) => {
    BrowserWindow.getAllWindows()[0].setSize(1280, 860);
    // Its pull requests aren't on GitHub.
    shell.openExternal = async () => {};
  });
  await page.locator(".kanban .task-row").first().waitFor({ timeout: 20_000 });
  const working = ["Add gift cards", "Checkout spins on Safari"].map((title) => world.threads[title]);
  await page.evaluate((chats) => Promise.all(chats.map((chat) => window.api.sendSteer(chat, '/tool bash {"command":"sleep 900"}', [], {}))), working);
  return { app, page };
}

module.exports = { seed, launch };

if (require.main === module) {
  void (async () => {
    // A folder of its own, so one opened beside another doesn't empty the other's.
    const work = path.join(TMP, `demo-${process.pid}`);
    const world = await seed(work);
    const { app } = await launch(world);
    console.log("The demo is open. Quit it to end this.");
    await new Promise((resolve) => app.on("close", resolve));
    world.cloud.close();
    fs.rmSync(work, { recursive: true, force: true });
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
