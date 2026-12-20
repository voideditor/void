// Exercise the normal question UI through Void's bash tool. The agent, repository and command runner are fixtures.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { TMP, shotPrefix } = require("./lib/scratch");

test("only an explicit choice runs a command, from commit through merge", async (t) => {
  const { app, page, errors } = await folderless(t);
  const commit = { message: "Fix totals for refunded orders", files: ["src/cart.ts", "tests/cart totals.ts"] };
  const agent = await app.evaluateHandle(({ app, BrowserWindow, ipcMain }, commit) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const context = load("./agent/promptContext");
    const original = context.promptContext;
    const cwd = process.env.VOID_DATA_DIR;
    context.promptContext = async (...args) => ({
      ...await original(...args), cwd, lead: { repo: cwd, task: cwd, projectId: "fixture", model: "test" },
    });
    const status = load("./status");
    status.defaultBranchOf = status.baseOf = async () => "main";
    ipcMain.removeHandler("gitHubAccount");
    ipcMain.handle("gitHubAccount", () => ({ signedIn: true, gh: true, login: "fixture" }));
    let committed = false, pushed = false, opened = false;
    const pr = { number: 12, url: "https://example.org/demo/pull/12", baseRefName: "main", state: "OPEN", isDraft: false };
    load("./github").branchPullRequests = async () => opened ? [pr] : [];
    load("./github").pullRequestChecks = async () => "ready";
    load("./gitPermissions").gitPermissions = async () => ({ commits: true, commit: "ask", push: "ask", prs: true, create: "ask", merge: "ask" });
    load("./git").git = async (_, name, ...args) => {
      if (name === "symbolic-ref") return "checkout";
      if (name === "remote") return "example";
      if (name === "check-ref-format") return "";
      if (name === "rev-parse") return "a".repeat(40);
      if (name === "rev-list") return committed && !(pushed && args.includes("--remotes")) ? "1" : "0";
      if (name === "status") return committed ? "" : [" M src/cart.ts", "?? tests/cart totals.ts", ""].join(args.includes("-z") ? "\0" : "\n");
      throw new Error("Unexpected repository operation");
    };
    const seen = { commands: [] };
    load("./tasks").run = async (command) => {
      seen.commands.push(command);
      if (command.includes(" commit ")) committed = true;
      if (command.startsWith("git push") && !command.includes("refs/heads/")) pushed = true;
      if (command.startsWith("gh pr create")) opened = true;
      return { exitCode: 0, output: "", timedOut: false };
    };
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Fix checkout totals");
      const call = async (method, params) => {
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        });
        return (await response.json()).result;
      };
      const bash = (command) => call("tools/call", { name: "bash", arguments: { command } });
      seen.tools = (await call("tools/list")).tools.map((tool) => tool.name);
      seen.system = turn.system;
      await bash(`git commit -m '${commit.message}' -- '${commit.files.join("' '")}'`);
      seen.typed = await bash("git push origin HEAD:refs/heads/custom");
      seen.feedback = await bash("git push origin HEAD:refs/heads/feedback");
      seen.declined = await bash("git push origin HEAD:refs/heads/declined");
      await bash("git push origin HEAD:refs/heads/release/refunds");
      await bash("git push -u origin HEAD");
      await bash(`gh pr create --base main --head checkout --title '${commit.message}' --body 'Refunds reduce the order total.'`);
      await bash("gh pr merge 12 --squash --match-head-commit " + "a".repeat(40));
      say("Decision received");
    };
    return seen;
  }, commit);
  const input = page.locator(".new-chat textarea");
  await input.fill("Fix how checkout handles refunds");
  await input.press("Enter");
  const card = page.locator(".messages:not([hidden]) .messages-inner > .asks");
  const prefix = shotPrefix();
  async function capture(suffix) {
    if (!prefix) return;
    for (const mode of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: mode });
      await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
      await card.screenshot({ path: path.join(TMP, "shots", prefix + suffix + "-" + mode + ".png") });
    }
  }
  const own = card.locator(".question-option-other textarea.question-other");
  const choose = (name) => card.getByRole("button", { name, exact: true }).click();
  async function question(action, about) {
    await card.filter({ hasText: about }).waitFor();
    assert.deepEqual(await card.getByRole("button").allTextContents(), [action, "Not now"]);
    assert.equal(await card.locator("button.primary").textContent(), action);
    assert.equal(await card.getByRole("radio").count(), 0);
    assert.equal(await own.getAttribute("placeholder"), "Something else…");
    assert.equal(await own.inputValue(), "");
    const insets = await own.evaluate((field) => {
      const card = field.closest(".asks-shown").getBoundingClientRect();
      const row = field.closest(".question-option-other").getBoundingClientRect();
      return [row.left - card.left, card.right - row.right, row.right - field.getBoundingClientRect().right];
    });
    assert.deepEqual(insets, [12, 12, 9], "the clickable reply spans the card and its text fills the space after the icon");
  }
  await question("Commit", commit.message);
  for (const file of commit.files) assert.ok((await card.textContent()).includes(file));
  await capture("");
  await choose("Commit");

  // Empty Enter leaves the question open. A typed copy of a button's label is feedback.
  await question("Push", "origin/custom");
  await own.press("Enter");
  assert.ok(await card.filter({ hasText: "origin/custom" }).isVisible());
  assert.equal(await agent.evaluate((seen) => seen.commands.length), 1);
  await own.fill("Push");
  assert.equal(await agent.evaluate((seen) => seen.commands.length), 1);
  await own.press("Enter");
  await question("Push", "origin/feedback");
  await own.fill("Hold off.");
  const oneLine = await own.evaluate((field) => field.clientHeight);
  await own.press("Shift+Enter");
  await page.keyboard.insertText("Review the tests first.");
  assert.equal(await own.inputValue(), "Hold off.\nReview the tests first.");
  assert.ok(await own.evaluate((field) => field.clientHeight) > oneLine);
  await own.press("Enter");
  await question("Push", "origin/declined");
  await choose("Not now");
  await question("Push", "origin/release/refunds");
  assert.equal(await agent.evaluate((seen) => seen.commands.length), 1);
  assert.match(await card.textContent(), /checkout/);
  await capture("-push");
  await choose("Push");
  await question("Push", "origin/checkout");
  await choose("Push");
  await question("Create PR", "Refunds reduce the order total.");
  assert.ok((await card.textContent()).includes(commit.message));
  assert.match(await card.textContent(), /main/);
  await capture("-create");
  await choose("Create PR");
  await question("Merge PR", "#12");
  assert.match(await card.textContent(), /main/);
  await capture("-merge");
  await choose("Merge PR");
  await page.getByText("Decision received").waitFor();
  assert.equal(await card.count(), 0);
  const seen = await agent.jsonValue();
  assert.doesNotMatch([seen.system, ...seen.tools].join(" "), /user_git_preferences|propose_(commit|push|create_pr|merge_pr)/);
  assert.ok(seen.tools.includes("ask_user_options") && seen.tools.includes("ask_user_text"));
  const answer = (reply) => {
    const result = JSON.parse(reply.content[0].text);
    assert.equal(result.ran, false);
    return Object.values(result.answers)[0];
  };
  assert.equal(answer(seen.typed), "Push");
  assert.equal(answer(seen.feedback), "Hold off.\nReview the tests first.");
  assert.equal(answer(seen.declined), "Not now");
  await page.locator(".message-text").filter({ hasText: "Review the tests first." }).waitFor();
  assert.equal(seen.commands.length, 5);
  const [saved, release, push, create, merge] = seen.commands;
  assert.match(saved, /commit --only/);
  assert.match(saved, /tests\/cart totals\.ts/);
  assert.match(release, /HEAD:refs\/heads\/release\/refunds/);
  assert.match(push, /^git push -u origin HEAD$/);
  assert.match(create, /^gh pr create/);
  assert.equal(merge, "gh pr merge 12 --squash --match-head-commit " + "a".repeat(40));
  assert.deepEqual(errors, []);
});
