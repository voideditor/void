// Signing out stops every running session (main/stopSessions.ts), in the built app, hidden, with the mock model and the
// stand-in account (--mock-ai). Four sessions run: one replying; one whose reply is over, its command still going in the
// background; one whose pull request PR bots are reviewing, two going and one waiting its turn; and one idle that waits on two background
// agents, the quick one done, its report held for the slow one. Sign out's question counts them; signed out, all of it's
// stopped, and the idle one isn't woken by the report that comes to it then, nor the review waiting begun. Signed in again,
// nothing has gone on by itself, the first has Resume, and that has it reply. GitHub's a stand-in (fakes/github.js).
// Usage: node e2e/sign-out.js
const { _electron: electron } = require("playwright-core");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { fakeGitHub } = require("./fakes/github");
const { TMP } = require("./lib/scratch");

const WORK = path.join(TMP, "sign-out");
const DATA = path.join(WORK, "data");
const HOME = path.join(WORK, "home");
const REPO = path.join(WORK, "demo");

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got).slice(0, 1200)}`}`);
  if (!ok) failures++;
}
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  let got;
  while (Date.now() < end) {
    got = await fn();
    if (got) return got;
    await new Promise((r) => setTimeout(r, 25));
  }
  return got;
}

fs.rmSync(WORK, { recursive: true, force: true });
for (const dir of [path.join(DATA, "threads"), HOME, REPO]) fs.mkdirSync(dir, { recursive: true });
const github = fakeGitHub(WORK, "acme/demo");
const env = { ...process.env, ...github.env, HOME, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
fs.writeFileSync(path.join(REPO, "README.md"), "# Demo\n");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env });
for (const args of [["init", "-qb", "main"], ["add", "."], ["commit", "-qm", "init"], ["remote", "add", "origin", github.remote], ["push", "-q", "origin", "main"]]) git(REPO, ...args);
// A worktree of its own for the session reviewed, its work pushed for its pull request: the mock reviews it a minute late.
const REVIEWED = path.join(WORK, "reviewed");
git(REPO, "worktree", "add", "-qb", "reviewed", REVIEWED);
fs.writeFileSync(path.join(REVIEWED, "notes.md"), "review slowly\n");
for (const args of [["add", "."], ["commit", "-qm", "Write the notes"], ["push", "-q", "origin", "reviewed"]]) git(REVIEWED, ...args);
const write = (name, value) => fs.writeFileSync(path.join(DATA, `${name}.json`), JSON.stringify(value));
write("projects", [{ id: "p-demo", name: "demo", path: REPO }]);
write("api-keys", { anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } });
write("chat-settings", { autoApprove: true });
// Getting started gone through before, so signing in again opens the app, not its AI connections.
write("getting-started", { connections: true, done: true });
const at = Date.now() - 60_000;
const chat = (title, worktreePath = REPO, worktreeLabel = "main") => {
  const id = randomUUID();
  write(`threads/${id}`, { id, projectId: "p-demo", worktreePath, worktreeLabel, title, createdAt: at, updatedAt: at, readAt: at, messages: [] });
  return { id, title };
};
// One interrupted, for the icon's badge: nothing of it runs.
const failed = randomUUID();
write(`threads/${failed}`, { id: failed, projectId: "p-demo", worktreePath: REPO, worktreeLabel: "main", title: "Failed", createdAt: at, updatedAt: at, readAt: at, failed: { at, why: "The model is overloaded." }, messages: [{ id: "m-failed", role: "user", text: "Failed", createdAt: at }] });
const [replying, command, waiting, reviewed] = [chat("Replying"), chat("Command"), chat("Waiting"), chat("Reviewed", REVIEWED, "reviewed")];
const RUNS = path.join(DATA, "review-runs.json");
const allReviews = () => { try { return JSON.parse(fs.readFileSync(RUNS, "utf8")); } catch { return []; } };
/** The PR bots' reviews, but those `looked` leaves. */
const reviews = () => allReviews().filter((r) => r.reviewerId !== "b-gone");
/** A look for reviews to begin, made since: it ends one left going by an app that's gone (no process has its id), first thing. */
async function looked() {
  const left = { id: randomUUID(), reviewerId: "b-gone", reviewer: "Gone", projectId: "p-demo", task: null, commit: { sha: "0".repeat(40), subject: "" }, review: { state: "running" }, at, chat: randomUUID(), app: { pid: 999_999, since: at } };
  // Written whole at once, as the app writes it: it's reading it meanwhile.
  fs.writeFileSync(`${RUNS}.left`, JSON.stringify([...allReviews(), left]));
  fs.renameSync(`${RUNS}.left`, RUNS);
  return until(() => allReviews().find((r) => r.id === left.id)?.review.state === "none");
}
const saved = (id) => JSON.parse(fs.readFileSync(path.join(DATA, "threads", `${id}.json`), "utf8"));
const agents = () => fs.readdirSync(path.join(DATA, "threads")).filter((f) => /^[\da-f-]{36}\.json$/.test(f)).map((f) => saved(f.slice(0, -5))).filter((t) => t.role === "background");
const tool = (name, input) => `/tool ${name} ${JSON.stringify(input)}`;

(async () => {
  const app = await electron.launch({
    executablePath: require("electron"),
    args: [path.join(__dirname, ".."), "--hidden", "--mock-ai"],
    env: { ...env, PATH: `${github.bin}:${process.env.PATH}`, VOID_DATA_DIR: DATA, VOID_REVIEW_EVERY_MS: "200", VOID_PRS_EVERY_MS: "200" },
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const state = () => page.evaluate(() => window.api.getState());
    const busy = async (id) => (await state()).replying.includes(id);
    const open = async ({ title }) => {
      await page.locator(".tree .row-main", { has: page.locator('.label:text-is("demo")') }).click();
      await page.locator(`.kanban .task-row[data-title="${title}"]`).click();
    };
    const send = async (to, text) => {
      await open(to);
      const box = page.locator(`.thread[data-chat="${to.id}"] .thread-composer [role=textbox]`);
      await box.fill(text);
      await box.press("Enter");
    };
    const signOut = async () => {
      await page.locator(".sidebar .row-main", { hasText: /^Settings$/ }).click();
      await page.locator('.page.settings [data-section="account"]').getByRole("button", { name: "Sign out" }).click();
      return page.getByRole("alertdialog");
    };
    /** Sign out's question answered Cancel, and Settings, over the app, closed. */
    const cancel = async (question) => {
      await question.getByRole("button", { name: "Cancel" }).click();
      await question.waitFor({ state: "detached" });
      await page.click(".page-back");
      await page.locator(".page.settings").waitFor({ state: "detached" });
    };
    await page.waitForSelector(".sidebar .row");

    // ---- one running: the question's words for one
    await send(replying, tool("bash", { command: "sleep 60.5531" }));
    await until(async () => (await busy(replying.id)) && (await state()).replyingSince[replying.id]);
    const one = await signOut();
    const forOne = await one.locator(".alert-description").innerText();
    check(forOne === "See you again soon, someone. Note that this will stop your 1 running session.", "one running: the question says it stops it", forOne);
    await cancel(one);
    check(await busy(replying.id), "Cancel leaves it running");

    // ---- four: a reply, a command alone, background agents alone, and PR bots alone
    await send(command, tool("bash", { command: "sleep 60.5532", run_in_background: true }));
    const running = async (id) => (await state()).work[id]?.some((w) => w.endedAt === null) ?? false;
    check(await until(async () => !(await busy(command.id)) && (await running(command.id))), "a command goes on in the background, its reply over");
    await send(waiting, [
      tool("start_background_agent", { title: "Quick", prompt: "(quiet)" }),
      tool("start_background_agent", { title: "Slow", prompt: tool("bash", { command: "sleep 60.5533" }) }),
    ].join("\n"));
    const held = await until(async () => {
      const [now, quick, slow] = [await state(), agents().find((t) => t.title === "Quick"), agents().find((t) => t.title === "Slow")];
      return quick?.messages.at(-1)?.role === "assistant" && !quick.owed && slow?.owed && now.replying.includes(slow.id) && !now.replying.includes(quick.id) && !now.replying.includes(waiting.id);
    });
    check(held, "a session idle, one of its background agents done, the other at work", agents().map((t) => [t.title, t.owed, t.messages.length]));
    for (const name of ["One", "Two", "Three"]) await page.evaluate((name) => window.api.addRepoReviewer({ projectId: "p-demo", name, instructions: "Check it." }), name);
    github.open({ number: 1, title: "Write the notes", branch: "reviewed" });
    const reviewing = await until(async () => {
      const now = await state();
      return reviews().length === 2 && reviews().every((r) => r.review.state === "running" && now.replying.includes(r.chat)) && !now.replying.includes(reviewed.id);
    }, 30000);
    check(reviewing, "a session idle, two PR bots reviewing its pull request, the third waiting its turn", reviews().map((r) => [r.reviewer, r.review.state]));
    const badge = () => app.evaluate(({ app }) => app.getBadgeCount());
    check(await until(badge), "a session interrupted: on the icon's badge", await badge());
    const four = await signOut();
    const forAll = await four.locator(".alert-description").innerText();
    check(forAll === "See you again soon, someone. Note that this will stop your 4 running sessions.", "four running: the question counts each session once", forAll);

    // ---- signed out: all of it stopped, and nothing started by it
    await four.getByRole("button", { name: "Sign out" }).click();
    await page.locator(".welcome").waitFor();
    check(await until(async () => (await badge()) === 0), "signed out: nothing on the icon's badge", await badge());
    check(await until(async () => (await state()).replying.length === 0 && !(await running(command.id)) && !(await running(waiting.id))), "signed out: every reply, command and background agent stopped", await state().then((s) => [s.replying, s.work]));
    check(await until(() => saved(replying.id).stopped?.by === "you"), "the reply stopped as by its Stop", saved(replying.id).stopped);
    const reported = await until(() => saved(waiting.id).messages.some((m) => m.app && m.text.includes("Background agent Quick finished")) && saved(waiting.id).stopped?.by === "you");
    const last = saved(waiting.id).messages.at(-1);
    check(reported && last.role === "user" && !(await busy(waiting.id)), "the report held for the idle one comes to it, and starts no reply", { stopped: saved(waiting.id).stopped, last });

    const stopped = await until(() => reviews().every((r) => r.review.state === "none"), 30000);
    // Two looks: the second begins once the first is over, whatever it began with it.
    const passed = (await looked()) && (await looked());
    check(stopped && passed && reviews().length === 2 && reviews().every((r) => r.review.state === "none") && github.comments().length === 0 && !(await busy(reviewed.id)), "the PR bots' reviews stopped, nothing said on the pull request, and the one waiting never begun", { stopped, passed, comments: github.comments(), runs: reviews().map((r) => [r.reviewer, r.review.state]) });

    // ---- signed in again: nothing's gone on by itself; Resume has it reply
    await page.locator(".welcome").getByRole("button", { name: "Continue with Google", exact: true }).click();
    await page.waitForSelector(".sidebar .row");
    check((await state()).replying.length === 0, "signed in again: nothing's gone on by itself", (await state()).replying);
    const none = await signOut();
    const forNone = await none.locator(".alert-description").innerText();
    check(!forNone.includes("Note that"), "none running: the question says nothing of them", forNone);
    await cancel(none);
    await open(replying);
    const before = saved(replying.id).messages.length;
    await page.locator(`.thread[data-chat="${replying.id}"]`).getByRole("button", { name: "Resume" }).click();
    check(await until(async () => saved(replying.id).messages.length >= before + 2 && saved(replying.id).messages.at(-1).role === "assistant" && !(await busy(replying.id))), "Resume has the stopped one reply again", saved(replying.id).messages.slice(before));
    check(errors.length === 0, "no errors", errors);
  } finally {
    await app.close();
  }
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
