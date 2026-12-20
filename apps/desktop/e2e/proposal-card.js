// Drive the actual proposal tool and inline card. The agent and repository are fixtures. No command is executed.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { folderless } = require("./lib/folderless");
const { TMP, shotPrefix } = require("./lib/scratch");

test("a completed change can offer one commit and push without a user request to ship", async (t) => {
  const { app, page, errors } = await folderless(t);
  const commit = { message: "Fix totals for refunded orders", files: ["src/cart.ts", "tests/cart totals.ts"] };
  const agent = await app.evaluateHandle(({ app, BrowserWindow }, commit) => {
    BrowserWindow.getAllWindows()[0].setSize(1200, 860);
    const load = process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/dist/main/main.js");
    const context = load("./agent/promptContext");
    const original = context.promptContext;
    context.promptContext = async (...args) => ({
      ...await original(...args), lead: { repo: "fixture", task: "fixture", projectId: "fixture", model: "test" },
    });
    const status = load("./status");
    status.defaultBranchOf = status.baseOf = async () => "main";
    load("./github").branchPullRequests = async () => [];
    load("./gitPermissions").gitPermissions = async () => ({ commits: true, push: "ask", prs: false });
    load("./git").git = async (_, name, ...args) => {
      if (name === "symbolic-ref") return "checkout";
      if (name === "remote") return "example";
      if (name === "rev-parse") return "abc";
      if (name === "rev-list") return "0";
      if (name === "status") return [" M src/cart.ts", "?? tests/cart totals.ts", ""].join(args.includes("-z") ? "\0" : "\n");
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
      seen.proposal = await call("propose_push", { summary: "Refunds now reduce the order total. The checkout tests passed.", commit });
      say("Decision received");
    };
    return seen;
  }, commit);
  const input = page.locator(".new-chat textarea");
  await input.fill("Fix how checkout handles refunds");
  await input.press("Enter");
  const card = page.locator(".messages:not([hidden]) .messages-inner > .asks");
  const accept = card.getByRole("button", { name: "Commit and push", exact: true });
  await accept.waitFor();
  assert.equal(await card.locator(".asks-title").textContent(), "Commit and push checkout");
  assert.deepEqual(await card.locator("pre").allTextContents(), [commit.message, commit.files.join("\n")]);
  assert.equal(await card.getByRole("button", { name: "Not now" }).count(), 1);
  const prefix = shotPrefix();
  if (prefix) for (const mode of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: mode });
    await app.evaluate(({ nativeTheme }, mode) => (nativeTheme.themeSource = mode), mode);
    await card.screenshot({ path: path.join(TMP, "shots", prefix + "-" + mode + ".png") });
  }
  await accept.click();
  await page.getByText("Decision received").waitFor();
  assert.equal(await card.count(), 0);
  const { system, preferences, proposal } = await agent.jsonValue();
  assert.match(system, /call propose_push immediately/);
  assert.match(preferences.next, /propose_push now/);
  assert.equal(proposal.approved, true);
  assert.match(proposal.command, /git push -u origin HEAD$/);
  assert.deepEqual(errors, []);
});
