// Run after building. Only the proposal and approval checks run. All repository reads use this fixture.
const assert = require("node:assert/strict");
const { test } = require("node:test");

function fake(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const task = "/tmp/project/checkout";
const lead = { task, repo: "/tmp/project", projectId: "project", model: "model" };
const store = { layout: async () => ({ branches: {} }) };
let repo;
fake("git", {
  git: async (cwd, ...args) => {
    assert.equal(cwd, task);
    switch (args[0]) {
      case "symbolic-ref": return repo.branch;
      case "remote": return repo.origin;
      case "rev-parse": return repo.head;
      case "rev-list": return String(repo.unpushed);
      case "status": {
        const separator = args.includes("-z") ? "\0" : "\n";
        return repo.status.map((entry) => entry + separator).join("");
      }
      default: throw new Error("Unexpected repository read " + args[0]);
    }
  },
});
fake("github", {
  branchPullRequests: async () => [],
  CO_AUTHOR_EMAIL: "noreply@voideditor.com",
  CO_AUTHOR: "Co-Authored-By: Void <noreply@voideditor.com>",
});
fake("gitPermissions", { gitPermissions: async () => repo.permissions });
fake("skills", { skillText: async () => "Push this branch to origin." });
fake("status", { defaultBranchOf: async () => "main", baseOf: async () => "main" });
fake("shellEnv", { commandShellName: "bash" });

const { gate, shippingTools, turnOver } = require("../dist/main/agent/shipping");
const { withCredit } = require("../dist/main/agent/gitCommands");
const { requestLabel } = require("../dist/main/requests");
const summary = "Checkout totals are fixed and tested.";
const commit = { message: "Fix checkout totals", files: ["src/cart.ts", "tests/cart totals.ts"] };

function fixture(t, answer = true) {
  repo = {
    branch: "checkout",
    origin: "https://example.org/project",
    head: "a".repeat(40),
    unpushed: 0,
    status: [" M src/cart.ts", "?? tests/cart totals.ts", "M  unrelated.txt"],
    permissions: { commits: true, push: "ask", prs: true, create: "ask", merge: "ask" },
  };
  const cards = [];
  const ctx = {
    threadId: "task", lead, cwd: task, signal: new AbortController().signal,
    ask: async (_, card) => {
      cards.push(card);
      return answer;
    },
  };
  t.after(() => turnOver(ctx.threadId));
  const tools = shippingTools(ctx, store, lead);
  const propose = (input = { summary, commit }) => tools.propose_push.execute(input, { toolCallId: "ship" });
  const check = (command) => gate(ctx, "bash", withCredit(command));
  return { ctx, cards, propose, check };
}

test("one approval covers the exact commit and push through Void's shell once", async (t) => {
  const { ctx, cards, propose, check } = fixture(t);
  const { approved, command } = await propose();
  assert.equal(approved, true);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].step, "push");
  assert.equal(requestLabel(cards[0]), "Approve a commit and push");
  assert.deepEqual(cards[0].commit.files, commit.files);
  assert.ok(cards[0].commit.message.startsWith(commit.message));
  assert.match(command, /commit .*--only/);
  assert.ok(command.includes(commit.message));
  for (const file of commit.files) assert.ok(command.includes(file));
  assert.doesNotMatch(command, /unrelated\.txt/);
  assert.match(command, /git push -u origin HEAD$/);
  for (const changed of [
    command.replaceAll("src/cart.ts", "unrelated.txt"),
    command.replace(commit.message, "Change something else"),
    command.replace("origin HEAD", "origin HEAD:other"),
    command + " && echo extra",
    "git push -u origin HEAD",
  ]) {
    assert.notEqual(changed, command);
    await assert.rejects(check(changed), /propose_push/);
  }
  await assert.rejects(gate(ctx, "run_in_terminal", command), /propose_push/);
  assert.equal(await check(command), "pass");
  await assert.rejects(check(command), /propose_push/);
});

test("Not now grants no permission to push", async (t) => {
  const { cards, propose, check } = fixture(t, false);
  const result = await propose();
  assert.equal(cards.length, 1);
  assert.equal(result.approved, false);
  assert.equal(result.command, undefined);
  await assert.rejects(check("git push -u origin HEAD"), /propose_push/);
});

test("disabled commits and missing origin both suppress the card", async (t) => {
  const { cards, propose } = fixture(t);
  repo.permissions.commits = false;
  assert.equal((await propose()).approved, false);
  repo.permissions.commits = true;
  repo.origin = "";
  assert.equal((await propose()).approved, false);
  assert.deepEqual(cards, []);
});

test("a directory or unchanged file cannot be offered as a changed file", async (t) => {
  const { cards, propose } = fixture(t);
  for (const file of ["src", "unchanged.txt"]) {
    await assert.rejects(propose({ summary, commit: { ...commit, files: [file] } }), /changed file/i);
  }
  assert.deepEqual(cards, []);
});

for (const [field, value] of [["branch", "other"], ["origin", "https://example.org/other"], ["head", "b".repeat(40)]]) {
  test("a changed " + field + " invalidates the combined approval", async (t) => {
    const { propose, check } = fixture(t);
    const { command } = await propose();
    repo[field] = value;
    await assert.rejects(check(command), /changed|verified/i);
  });
}

test("a committed change keeps the existing Push button and permission", async (t) => {
  const { cards, propose, check } = fixture(t);
  repo.status = [];
  repo.unpushed = 1;
  const result = await propose({ summary });
  assert.equal(result.approved, true);
  assert.deepEqual(cards, [{ kind: "proposal", step: "push", title: "Push checkout", description: summary }]);
  assert.equal(requestLabel(cards[0]), "Approve a push");
  assert.equal(await check("git push -u origin HEAD"), "pass");
});
