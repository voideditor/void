// Drive the actual proposal tool and inline card. The agent and repository are fixtures. No command is executed.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { TMP, shotPrefix } = require("./lib/scratch");

test("a completed change can offer Commit, Push, Create PR and Merge PR in order", async (t) => {
  const { app, page, errors } = await folderless(t);
  const commit = { message: "Fix totals for refunded orders", files: ["src/cart.ts", "tests/cart totals.ts"] };
  const agent = await app.evaluateHandle(({ app, BrowserWindow, ipcMain }, commit) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const context = load("./agent/promptContext");
    const original = context.promptContext;
    context.promptContext = async (...args) => ({
      ...await original(...args), lead: { repo: process.env.VOID_DATA_DIR, task: process.env.VOID_DATA_DIR, projectId: "fixture", model: "test" },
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
    const seen = {};
    load("./cli-agents/codex").codex.run = async (_, turn) => {
      const say = (delta) => turn.emit({ type: "text", delta });
      if (turn.ephemeral) return say("Fix checkout totals");
      const call = async (name, args) => {
        const response = await fetch(turn.mcp.url, {
          method: "POST", headers: { authorization: "Bearer " + turn.mcp.token },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
        });
        return JSON.parse((await response.json()).result.content[0].text);
      };
      seen.system = turn.system;
      seen.preferences = await call("user_git_preferences", {});
      const summary = "Refunds now reduce the order total. The checkout tests passed.";
      seen.combined = await call("propose_push", { summary, commit, destination: "release/refunds" });
      seen.commit = await call("propose_commit", { summary, commit });
      committed = seen.commit.approved;
      seen.release = await call("propose_push", { summary, destination: "release/refunds" });
      seen.push = await call("propose_push", { summary });
      pushed = seen.push.approved;
      seen.create = await call("propose_create_pr", { title: commit.message, description: summary });
      opened = seen.create.approved;
      seen.merge = await call("propose_merge_pr", { summary: "All checks passed for the refund fix." });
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
  await card.getByRole("button", { name: "Commit and push", exact: true }).waitFor();
  assert.equal(await card.locator(".asks-title").textContent(), "Commit and push checkout → origin/release/refunds");
  assert.deepEqual(await card.locator("pre").allTextContents(), [commit.message, commit.files.join("\n")]);
  await capture("-combined");
  await card.getByRole("button", { name: "Not now" }).click();
  const accept = card.getByRole("button", { name: "Commit", exact: true });
  await accept.waitFor();
  assert.equal(await card.locator(".asks-title").textContent(), "Commit to checkout");
  assert.deepEqual(await card.locator("pre").allTextContents(), [commit.message, commit.files.join("\n")]);
  assert.equal(await card.getByRole("button", { name: "Not now" }).count(), 1);
  await capture("");
  await accept.click();
  await card.getByRole("button", { name: "Push", exact: true }).waitFor();
  assert.equal(await card.locator(".asks-title").textContent(), "Push checkout → origin/release/refunds");
  await capture("-push");
  await card.getByRole("button", { name: "Push", exact: true }).click();
  await card.locator(".asks-title", { hasText: "origin/checkout" }).waitFor();
  for (const [action, title] of [["Push", "Push checkout → origin/checkout"], ["Create PR into main", commit.message], ["Merge PR", "Merge PR #12 into main"]]) {
    const button = card.getByRole("button", { name: action, exact: true });
    await button.waitFor();
    assert.equal(await card.locator(".asks-title").textContent(), title);
    assert.equal(await card.getByRole("button", { name: "Not now" }).count(), 1);
    await button.click();
  }
  await page.getByText("Decision received").waitFor();
  assert.equal(await card.count(), 0);
  const seen = await agent.jsonValue();
  assert.match(seen.system, /call propose_commit before staging/);
  assert.match(seen.preferences.next, /propose_commit now/);
  assert.doesNotMatch(seen.commit.command, /git push/);
  assert.equal(seen.combined.approved, false);
  assert.equal(seen.combined.command, undefined);
  assert.equal(seen.release.approved, true);
  assert.equal(seen.release.command, "git push origin 'HEAD:refs/heads/release/refunds'");
  assert.match(seen.push.command, /git push -u origin HEAD$/);
  assert.match(seen.create.command, /^gh pr create/);
  assert.match(seen.merge.command, /^gh pr merge 12 --squash --match-head-commit/);
  assert.deepEqual(errors, []);
});
