// Run after building. Check the shell's decisions without running commands. All repository reads use this fixture.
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
fake("status", { defaultBranchOf: async () => "main", baseOf: async () => "main" });
fake("shellEnv", { commandShellName: "bash" });
fake("tasks", {
  run: async (command) => ({ command, exitCode: 0 }),
  startTask: async () => { throw new Error("A checked action should finish before proceeding"); },
});
fake("agent/reports", {});

const { shellTools } = require("../dist/main/agent/shell");
const { checkCommand, checkedGitCommand } = require("../dist/main/agent/shipping");
const { plainCommands } = require("../dist/main/agent/gitCommands");
const { quote } = require("../dist/main/agent/commit");
const { isActionQuestion } = require("../dist/shared/specState");
const { isConfirmation } = require("../dist/shared/types");
const commit = "git commit -m 'Fix checkout totals' -- src/cart.ts 'tests/cart totals.ts'";
const push = "git push -u origin HEAD";
const create = "gh pr create --base main --head checkout --title 'Fix git push' --body 'Test git commit and git push.'";
const merge = "gh pr merge 17 --squash --match-head-commit " + "a".repeat(40);
const open = { number: 17, url: "https://example.org/project/pull/17", state: "OPEN", isDraft: false, baseRefName: "main" };

function fixture(t, respond = () => true) {
  repo = {
    branch: "checkout", origin: "https://example.org/project", head: "a".repeat(40), version: 1n,
    unpushed: 0, commits: 1, prs: [], checks: "ready",
    status: [" M src/cart.ts", "?? tests/cart totals.ts", "M  unrelated.txt"],
    permissions: { commits: true, commit: "ask", push: "ask", prs: true, create: "ask", merge: "ask" },
  };
  t.mock.method(fs, "lstat", async () => ({ isFile: () => true, ctimeNs: repo.version }));
  const questions = [];
  const controller = new AbortController();
  const ctx = {
    threadId: "task", lead, cwd: task, signal: controller.signal,
    ask: async (id, request) => {
      assert.equal(id, "call");
      assert.equal(request.kind, "questions");
      assert.ok(isActionQuestion(request));
      assert.ok(isConfirmation(request));
      assert.equal(request.questions.length, 1);
      const [q] = request.questions;
      assert.equal(request.confirm, ({ "Create PR": "create_pr", "Merge PR": "merge_pr" })[q.header] ?? true);
      assert.equal(q.options[1].label, "Not now");
      questions.push(q);
      return respond(q);
    },
  };
  const check = (command) => checkedGitCommand(ctx, store, "call", command);
  return { ctx, controller, questions, check };
}

test("a commit includes precisely the listed files and adds only new paths", async (t) => {
  const { check, questions } = fixture(t);
  const command = await check(commit);
  const [add, save] = plainCommands(command);
  assert.deepEqual(add.words, ["git", "--literal-pathspecs", "add", "--intent-to-add", "--", "tests/cart totals.ts"]);
  assert.deepEqual(save.words.slice(0, 6), ["git", "--literal-pathspecs", "commit", "--only", "-m", "Fix checkout totals"]);
  assert.deepEqual(save.words.slice(-3), ["--", "src/cart.ts", "tests/cart totals.ts"]);
  assert.equal(command.match(/Co-Authored-By: Void/g).length, 1);
  assert.match(questions[0].question, /Fix checkout totals.*checkout\?\n\nsrc\/cart.ts\ntests\/cart totals.ts$/);
  assert.doesNotMatch(command + questions[0].question, /unrelated|git push/);
});

test("refuses directories, missing, partially staged, repeated and implicit files", async (t) => {
  const { check, questions } = fixture(t);
  repo.status.push("MM mixed", "?? dir/");
  for (const path of ["dir/", "missing", "mixed", "src/cart.ts src/cart.ts", ".", "'*'"]) {
    await assert.rejects(check("git commit -m 'test' -- " + path));
  }
  await assert.rejects(check("git commit -am 'test'"));
  assert.equal(questions.length, 0);
});

test("file names, messages and push destinations are literal arguments", async (t) => {
  const { check } = fixture(t);
  const file = "src/it's a [test].ts";
  const message = "Don't expand $(example) or $HOME";
  repo.status = [" M " + file];
  const [save] = plainCommands(await check("git commit -m " + quote(message) + " -- " + quote(file)));
  assert.equal(save.words[5], message);
  assert.equal(save.words.at(-1), file);
  const ref = "HEAD:refs/heads/release/customer's-$fix";
  const [publish] = plainCommands(await check("git push origin " + quote(ref)));
  assert.deepEqual(publish.words, ["git", "push", "origin", ref]);
});

test("a commit needs no remote, but a push needs exactly one", async (t) => {
  const { check, questions } = fixture(t);
  repo.origin = "";
  assert.match(await check(commit), /commit --only/);
  await assert.rejects(check(push), /origin/);
  repo.origin = "a\nb";
  await assert.rejects(check(push), /origin/);
  assert.equal(questions.length, 1);
});

test("the question names the branch pair, including an already published commit going to a new branch", async (t) => {
  const { check, questions } = fixture(t);
  const command = await check("git push origin HEAD:refs/heads/andrew-dev");
  assert.match(questions[0].question, /checkout to origin\/andrew-dev/);
  assert.doesNotMatch(command, / -u /);
  assert.deepEqual(plainCommands(command)[0].words, ["git", "push", "origin", "HEAD:refs/heads/andrew-dev"]);
  assert.equal(await check(push), push);
  assert.equal(questions.length, 2);
});

test("no multiple commands, other remotes, force pushes, non-branch refs or wrappers", async (t) => {
  const { check, questions } = fixture(t);
  for (const args of ["--force origin HEAD", "origin +HEAD:release", "origin HEAD:refs/tags/x", "other HEAD", "origin :x", "origin HEAD:..", "origin HEAD:one HEAD:two", "-u origin HEAD:other", "origin HEAD:refs/heads/HEAD"]) {
    await assert.rejects(check("git push " + args));
  }
  for (const command of [commit + " && " + push, push + " && echo done", "sh -c 'git push origin HEAD'", "git -C /elsewhere push origin HEAD"]) {
    await assert.rejects(check(command));
  }
  assert.equal(questions.length, 0);
});

test("normal commands keep ordinary permissions and other shell surfaces cannot skip a Git question", async (t) => {
  const { check, ctx } = fixture(t);
  assert.equal(await check("git status --short"), null);
  for (const tool of ["run_in_terminal", "start_preview", "Run command"]) assert.throws(() => checkCommand(ctx, tool, push));
  for (const role of ["branch", "background", "review"]) {
    assert.throws(() => checkCommand({ ...ctx, lead: null, [role]: true }, "bash", push), /Main agent/);
    assert.doesNotThrow(() => checkCommand({ ...ctx, lead: null, [role]: true }, "bash", commit));
  }
});

for (const [field, value] of [["branch", "other"], ["origin", "another"], ["head", "b".repeat(40)], ["version", 2n]]) {
  test("a changed " + field + " invalidates the answer", async (t) => {
    const { check } = fixture(t, () => { repo[field] = value; return true; });
    await assert.rejects(check(field === "version" ? commit : push), /changed/);
  });
}

test("no approval transfers to the next request, and text is always feedback", async (t) => {
  const replies = [true, false, null, { reply: "Push" }, { reply: "Stop\nReview first" }];
  const { check, questions } = fixture(t, () => replies.shift());
  assert.equal(await check(push), push);
  const declined = await check(push);
  assert.equal(declined.ran, false);
  assert.equal(declined.answers[questions[1].question], "Not now");
  assert.equal((await check(push)).skipped, true);
  for (const text of ["Push", "Stop\nReview first"]) {
    const result = await check(push);
    assert.equal(result.ran, false);
    assert.deepEqual(Object.values(result.answers), [text]);
  }
  assert.equal(questions.length, 5);
});

test("stopping while a question is open cancels the command", async (t) => {
  const { check, controller } = fixture(t, () => { controller.abort(); return true; });
  await assert.rejects(check(push), { name: "AbortError" });
});

test("bash waits for checked commands and cancels before launch if stopped while preparing the environment", async (t) => {
  const { ctx, controller } = fixture(t);
  const run = () => shellTools(ctx, store).bash.execute({ command: push, run_in_background: true }, { toolCallId: "call" });
  assert.deepEqual(await run(), { command: push, exitCode: 0 });
  ctx.env = { values: async () => { controller.abort(); return {}; } };
  await assert.rejects(run(), { name: "AbortError" });
});

for (const mode of ["ask", "allow", "mixed"]) {
  test("commit through merge with " + mode + " settings", async (t) => {
    const { check, questions } = fixture(t);
    if (mode !== "ask") Object.assign(repo.permissions, { commit: "allow", create: "allow" });
    if (mode === "allow") Object.assign(repo.permissions, { push: "allow", merge: "allow" });
    assert.match(await check(commit), /commit --only/);
    assert.equal(await check(push), push);
    assert.match(await check(create), /Made with \[Void\]/);
    repo.prs = [open];
    assert.equal(await check(merge), merge);
    const labels = questions.map(q => q.options[0].label);
    assert.deepEqual(labels, mode === "allow" ? [] : mode === "ask" ? ["Commit", "Push", "Create PR", "Merge PR"] : ["Push", "Merge PR"]);
  });
}

test("project restrictions block disabled actions, including settings changed during a question", async (t) => {
  const { check, questions } = fixture(t, () => { repo.permissions.commits = false; return true; });
  repo.permissions.prs = false;
  await assert.rejects(check(create), /disabled/);
  await assert.rejects(check(merge), /disabled/);
  await assert.rejects(check(push), /uncommitted/);
  await assert.rejects(check(commit), /uncommitted/);
  assert.equal(questions.length, 1);
});

test("PR creation needs a pushed task branch with the right head, base and no open PR", async (t) => {
  const { check, questions } = fixture(t);
  repo.unpushed = 1;
  await assert.rejects(check(create), /Push/);
  repo.unpushed = 0;
  await assert.rejects(check(create.replace("--base main", "--base wrong")));
  await assert.rejects(check(create.replace("--head checkout", "--head other")));
  repo.prs = [open];
  await assert.rejects(check(create), /already open/);
  repo.prs = null;
  await assert.rejects(check(create), /GitHub access/);
  assert.equal(questions.length, 0);
});

test("only the checked revision can merge, even automatically", async (t) => {
  const { check, questions } = fixture(t);
  repo.permissions.merge = "allow";
  repo.prs = [open];
  for (const state of ["failed", "pending", "unavailable"]) {
    repo.checks = state;
    const waiting = await check(merge);
    assert.equal(waiting.watching, true);
    assert.equal(repo.watching.head, repo.head);
  }
  repo.checks = "changed";
  await assert.rejects(check(merge), /changed/);
  repo.checks = "ready";
  await assert.rejects(check(merge.replace("17", "18")));
  await assert.rejects(check(merge.replace(repo.head, "b".repeat(40))));
  assert.equal(await check(merge), merge);
  assert.equal(repo.watching, null);
  assert.equal(questions.length, 0);
});

test("CI is checked again when the user answers", async (t) => {
  const { check } = fixture(t, () => { repo.checks = "pending"; return true; });
  repo.prs = [open];
  assert.equal((await check(merge)).watching, true);
  assert.equal(repo.watching.number, 17);
});

test("a decline leaves no active merge watch", async (t) => {
  const { check } = fixture(t, () => false);
  repo.prs = [open];
  repo.watching = { number: 17 };
  assert.equal((await check(merge)).ran, false);
  assert.equal(repo.watching, null);
});
