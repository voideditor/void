// Run after building. Only the proposal and approval checks run. All repository reads use this fixture.
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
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
      case "check-ref-format":
        assert.match(args[1], /^refs\/heads\//);
        if (args[1].includes("..") || args[1].includes(":")) throw new Error("Invalid ref");
        return "";
      case "rev-parse": return repo.head;
      case "rev-list": return String(args.includes("--remotes") ? repo.unpushed : repo.commits);
      case "status": {
        const separator = args.includes("-z") ? "\0" : "\n";
        return repo.status.map((entry) => entry + separator).join("");
      }
      default: throw new Error("Unexpected repository read " + args[0]);
    }
  },
});
fake("github", {
  branchPullRequests: async () => repo.prs,
  pullRequestChecks: async (_, target) => {
    assert.equal(target.head, repo.head);
    assert.equal(target.number, 17);
    return repo.checks;
  },
  MADE_WITH: "Made with [Void](https://voideditor.com)",
  CO_AUTHOR_EMAIL: "noreply@voideditor.com",
  CO_AUTHOR: "Co-Authored-By: Void <noreply@voideditor.com>",
});
fake("agent/mergeWatch", {
  watchMerge: async (_, __, target) => { repo.watching = target; },
  cancelMerge: async () => { repo.watching = null; },
});
fake("gitPermissions", { gitPermissions: async () => repo.permissions });
fake("skills", { skillText: async () => "Push this branch to origin." });
fake("status", { defaultBranchOf: async () => "main", baseOf: async () => "main" });
fake("shellEnv", { commandShellName: "bash" });

const { gate, shippingTools, turnOver } = require("../dist/main/agent/shipping");
const { plainCommands, withCredit } = require("../dist/main/agent/gitCommands");
const { requestLabel } = require("../dist/main/requests");
const summary = "Checkout totals are fixed and tested.";
const commit = { message: "Fix checkout totals", files: ["src/cart.ts", "tests/cart totals.ts"] };

function fixture(t, answer = true) {
  repo = {
    branch: "checkout",
    origin: "https://example.org/project",
    head: "a".repeat(40),
    version: 1n,
    unpushed: 0,
    commits: 0,
    prs: [],
    checks: "ready",
    status: [" M src/cart.ts", "?? tests/cart totals.ts", "M  unrelated.txt"],
    permissions: { commits: true, commit: "ask", push: "ask", prs: true, create: "ask", merge: "ask" },
  };
  t.mock.method(fs, "lstat", async () => ({ isFile: () => true, ctimeNs: repo.version }));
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
  const call = (name, args = {}) => tools[name].execute(args, { toolCallId: name });
  return { ctx, cards, propose, check, call };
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
    await assert.rejects(check(changed), /propose_(push|commit)/);
  }
  await assert.rejects(gate(ctx, "run_in_terminal", command), /propose_commit/);
  assert.equal(await check(command), "pass");
  await assert.rejects(check(command), /propose_commit/);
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

for (const [field, value] of [["branch", "other"], ["origin", "https://example.org/other"], ["head", "b".repeat(40)], ["version", 2n]]) {
  test("a changed " + field + " invalidates the combined approval", async (t) => {
    const { propose, check } = fixture(t);
    const { command } = await propose();
    repo[field] = value;
    await assert.rejects(check(command), /changed|verified/i);
  });
}

test("a path staged only in part or a second push destination needs separate review", async (t) => {
  const { propose, cards } = fixture(t);
  repo.status[0] = "MM src/cart.ts";
  await assert.rejects(propose(), /partially staged/);
  repo.origin += "\nhttps://example.org/extra";
  assert.equal((await propose()).approved, false);
  assert.equal(cards.length, 0);
});

test("names and commit messages are literal shell arguments", async (t) => {
  const { propose, check } = fixture(t);
  const file = "src/it's a [test].ts";
  repo.status = [" M " + file];
  const message = "Don't expand $(example) or $HOME";
  const { command } = await propose({ summary, commit: { message, files: [file] } });
  const [save, push] = plainCommands(command);
  assert.deepEqual(save.words.slice(0, 6), ["git", "--literal-pathspecs", "commit", "--only", "-m", message]);
  assert.deepEqual(save.words.slice(-2), ["--", file]);
  assert.deepEqual(push.words, ["git", "push", "-u", "origin", "HEAD"]);
  assert.equal(await check(command), "pass");
});

test("a clean branch and a committed-only Push request with nothing to send show no card", async (t) => {
  const { propose, cards } = fixture(t);
  assert.equal((await propose({ summary })).approved, false);
  repo.status = [];
  assert.equal((await propose({ summary })).approved, false);
  assert.equal(cards.length, 0);
});

test("a committed change keeps the existing Push button and permission", async (t) => {
  const { cards, propose, check } = fixture(t);
  repo.status = [];
  repo.unpushed = 1;
  const result = await propose({ summary });
  assert.equal(result.approved, true);
  assert.deepEqual(cards, [{ kind: "proposal", step: "push", title: "Push to origin/checkout", description: summary, push: { source: "checkout", destination: "checkout" } }]);
  assert.equal(requestLabel(cards[0]), "Approve a push");
  await assert.rejects(check("git push origin HEAD:other"), /propose_push/);
  assert.equal(await check("git push -u origin HEAD"), "pass");
});

test("an already published commit can be pushed once to exactly the approved branch", async (t) => {
  const { cards, propose, check } = fixture(t);
  repo.status = [];
  repo.commits = 1;
  repo.unpushed = 0;
  const destination = "andrew-dev";
  const result = await propose({ summary, destination });
  assert.equal(result.approved, true);
  assert.equal(result.branch, "checkout");
  assert.equal(result.destination, destination);
  assert.deepEqual(cards[0].push, { source: "checkout", destination });
  assert.equal(cards[0].title, "Push to origin/andrew-dev");
  assert.deepEqual(plainCommands(result.command)[0].words, ["git", "push", "origin", "HEAD:refs/heads/andrew-dev"]);
  for (const args of [
    "origin HEAD", "origin HEAD:andrew-dev", "origin HEAD:refs/heads/main", "origin main:refs/heads/andrew-dev",
    "fork HEAD:refs/heads/andrew-dev", "origin HEAD:refs/tags/andrew-dev", "origin :refs/heads/andrew-dev",
    "-u origin HEAD:refs/heads/andrew-dev", "origin HEAD:refs/heads/andrew-dev && echo extra",
    "--force origin HEAD:refs/heads/andrew-dev", "origin +HEAD:refs/heads/andrew-dev", "origin HEAD:refs/heads/andrew-dev HEAD:main",
  ]) await assert.rejects(check("git push " + args), /propose_push/);
  assert.equal(await check(result.command), "pass");
  await assert.rejects(check(result.command), /propose_push/);
});

test("a push to a different branch doesn't prevent publishing the task branch by name", async (t) => {
  const { propose, check } = fixture(t);
  repo.status = [];
  repo.unpushed = 1;
  const first = await propose({ summary, destination: "release/v2" });
  assert.equal(await check(first.command), "pass");
  repo.unpushed = 0;
  const second = await propose({ summary, destination: repo.branch });
  assert.equal(second.command, "git push -u origin HEAD");
  await assert.rejects(check(first.command), /propose_push/);
  assert.equal(await check(second.command), "pass");
});

test("the destination is one literal argument even when it contains shell punctuation", async (t) => {
  const { propose, check } = fixture(t);
  const destination = "release/customer's-$fix";
  const { command } = await propose({ summary, destination });
  assert.deepEqual(plainCommands(command)[0].words, ["git", "push", "origin", "HEAD:refs/heads/" + destination]);
  assert.equal(await check(command), "pass");
});

test("an explicit push still checks the source commit", async (t) => {
  const { propose, check } = fixture(t);
  repo.status = [];
  repo.unpushed = 1;
  const { command } = await propose({ summary, destination: "andrew-dev" });
  repo.head = "b".repeat(40);
  await assert.rejects(check(command), /changed/);
});

test("a push destination must be a single, visible branch name", async (t) => {
  const { cards, propose } = fixture(t);
  repo.unpushed = 1;
  for (const destination of ["", "-f", "HEAD", "refs/tags/v1", "HEAD:main", "a..b", "dev\u202emain", "ma\u200bin"]) {
    assert.equal((await propose({ summary, destination })).approved, false, destination);
  }
  assert.deepEqual(cards, []);
});

test("Commit and push quotes its exact destination and rechecks it along with the files", async (t) => {
  const { cards, propose, check } = fixture(t);
  const destination = "release/customer's-fix";
  const { command } = await propose({ summary, commit, destination });
  assert.deepEqual(cards[0].push, { source: "checkout", destination });
  assert.equal(cards[0].title, "Commit and push to origin/" + destination);
  assert.deepEqual(plainCommands(command).at(-1).words, ["git", "push", "origin", "HEAD:refs/heads/" + destination]);
  await assert.rejects(check(command.replace("release/", "other/")), /propose_commit/);
  assert.equal(await check(command), "pass");
});

const open = { number: 17, url: "https://example.org/project/pull/17", state: "OPEN", baseRefName: "main", isDraft: false };
const pr = { title: "Fix totals", description: "Don't count refunds." };
for (const mode of ["ask", "allow", "mixed"]) {
  test("completed work proceeds through independent permissions in order (" + mode + ")", async (t) => {
    const { call, cards, check } = fixture(t);
    Object.assign(repo.permissions, mode === "mixed" ? { commit: "allow", create: "allow" } : { commit: mode, push: mode, create: mode, merge: mode });
    const actions = ["commit", "push", "create_pr", "merge_pr"];
    for (const step of actions) {
      const prefs = await call("user_git_preferences");
      assert.match(prefs.next, new RegExp("propose_" + step + " now"));
      assert.equal(prefs.work.origin, undefined);
      const args = step === "commit" ? { summary, commit } : step === "create_pr" ? pr : { summary };
      const { approved, command } = await call("propose_" + step, args);
      assert.equal(approved, true);
      assert.equal(await check(command), "pass");
      if (step === "commit") {
        assert.doesNotMatch(command, /git push|unrelated/);
        if (mode !== "allow") await assert.rejects(check("git push -u origin HEAD"), /propose_push/);
        repo.status = [];
        repo.commits = repo.unpushed = 1;
      } else if (step === "push") {
        repo.unpushed = 0;
      } else if (step === "create_pr") {
        assert.match(command, /--head 'checkout'/);
        repo.prs = [open];
      } else {
        assert.ok(command.endsWith("--match-head-commit " + repo.head));
        await assert.rejects(check(command), /propose_merge_pr/);
      }
    }
    assert.deepEqual(cards.map((c) => c.step), mode === "allow" ? [] : mode === "mixed" ? ["push", "merge_pr"] : actions);
    if (mode === "ask") {
      assert.equal(requestLabel(cards[0]), "Approve a commit");
      assert.deepEqual(cards[0].commit, commit);
    }
  });
}

test("commit approval is independent of origin, Push permission and full shell access", async (t) => {
  const { call, check, cards } = fixture(t, false);
  repo.origin = "";
  repo.permissions.push = "allow";
  const result = await call("propose_commit", { summary, commit });
  assert.equal(result.approved, false);
  assert.equal(cards.length, 1);
  await assert.rejects(check("git commit -m 'extra'"), /propose_commit/);
  repo.origin = "example";
  assert.equal((await call("propose_push", { summary, commit })).approved, false);
});

test("a PR cannot authorize a push, duplicate an existing PR or skip a failed lookup", async (t) => {
  const { call, cards, check } = fixture(t);
  repo.status = [];
  repo.commits = repo.unpushed = 1;
  repo.permissions.create = "allow";
  await assert.rejects(check("gh pr create --fill"), /propose_create_pr/);
  assert.equal((await call("propose_create_pr", pr)).approved, false);
  repo.permissions.create = "ask";
  repo.unpushed = 0;
  for (const prs of [[open], null]) {
    repo.prs = prs;
    assert.equal((await call("propose_create_pr", pr)).approved, false);
  }
  assert.equal(cards.length, 0);
  repo.prs = [];
  const { command } = await call("propose_create_pr", pr);
  await assert.rejects(check("git push origin HEAD && " + command), /propose_push/);
  repo.prs = [open];
  await assert.rejects(check(command), /changed/);
});

test("switching from automatic to Ask first invalidates a pending command", async (t) => {
  const { call, cards, check } = fixture(t);
  repo.permissions.commit = "allow";
  const { command } = await call("propose_commit", { summary, commit });
  repo.permissions.commit = "ask";
  await assert.rejects(check(command), /propose_commit/);
  assert.deepEqual(cards, []);
});

test("Don’t commit and Push only each stop the sequence at the configured point", async (t) => {
  const { call, cards, check } = fixture(t);
  repo.permissions.commits = false;
  assert.equal((await call("user_git_preferences")).next, undefined);
  assert.equal((await call("propose_commit", { summary, commit })).approved, false);
  await assert.rejects(check("git commit -m message"), /leave it uncommitted/i);
  repo.permissions.commits = true;
  repo.permissions.prs = false;
  repo.status = [];
  repo.commits = 1;
  assert.equal((await call("user_git_preferences")).next, undefined);
  assert.equal((await call("propose_create_pr", pr)).approved, false);
  repo.prs = [open];
  repo.checks = "pending";
  assert.equal((await call("propose_merge_pr", { summary })).approved, false);
  assert.equal(repo.watching, null);
  assert.deepEqual(cards, []);
});

test("only checked PRs can be offered, even with automatic merge enabled", async (t) => {
  const { call, cards, check } = fixture(t);
  repo.prs = [open];
  repo.permissions.merge = "allow";
  for (const checks of ["pending", "failed", "unavailable", "changed"]) {
    repo.checks = checks;
    const result = await call("propose_merge_pr", { summary });
    assert.equal(result.approved, false);
    assert.equal(Boolean(repo.watching), checks !== "changed");
    await assert.rejects(check("gh pr merge 17 --squash"), /propose_merge_pr/);
  }
  repo.checks = "ready";
  const { command } = await call("propose_merge_pr", { summary });
  repo.checks = "pending";
  await assert.rejects(check(command), /changed/);
  assert.deepEqual(cards, []);
});

test("declining a merge clears its watch and never grants an approval", async (t) => {
  const { call, check, cards } = fixture(t, false);
  repo.prs = [open];
  repo.checks = "pending";
  assert.equal((await call("propose_merge_pr", { summary })).watching, true);
  assert.equal(repo.watching.head, repo.head);
  assert.deepEqual(cards, []);
  repo.checks = "ready";
  assert.equal((await call("propose_merge_pr", { summary })).approved, false);
  assert.equal(repo.watching, null);
  await assert.rejects(check("gh pr merge 17 --squash --match-head-commit " + repo.head), /propose_merge_pr/);
});

test("a merge approval cannot push, switch commits or survive a change to HEAD", async (t) => {
  const { call, check } = fixture(t);
  repo.prs = [open];
  const { command } = await call("propose_merge_pr", { summary });
  await assert.rejects(check("git push origin HEAD && " + command), /propose_push/);
  await assert.rejects(check("gh pr merge 17 --squash"), /propose_merge_pr/);
  await assert.rejects(check(command.replace(repo.head, "b".repeat(40))), /propose_merge_pr/);
  repo.head = "b".repeat(40);
  await assert.rejects(check(command), /changed/);
});
