// Run after building. All repository, GitHub, chat and profile access is simulated in memory.
const assert = require("node:assert/strict");
const { test, beforeEach } = require("node:test");

function fake(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const lead = { projectId: "project", teamId: "team", task: "/task", repo: "/project", model: "model" };
const target = { number: 15, url: "https://example.org/project/pull/15", base: "main", branch: "checkout", head: "a".repeat(40) };
let saved, chat, permissions, archived, busy, branch, head, checks, reports;

fake("data", {
  dataFile: () => ({
    read: async () => structuredClone(saved),
    change: async (edit) => {
      saved = structuredClone(edit(saved));
      return saved;
    },
  }),
  store: {
    thread: async () => structuredClone(chat),
    worktreeArchived: async () => archived,
    projects: async () => [{ id: lead.projectId, path: lead.repo }],
    layout: async () => ({ branches: {} }),
  },
});
fake("git", {
  git: async (_, command) => {
    if (command === "symbolic-ref") return branch + "\n";
    if (command === "rev-parse") return head + "\n";
    throw new Error("Unexpected repository read " + command);
  },
});
fake("github", { pullRequestChecks: async (task, pr) => checks(task, pr) });
fake("gitPermissions", { gitPermissions: async () => permissions });
fake("replies", { isBusy: () => busy });

const watcher = require.resolve("../dist/main/agent/mergeWatch");
const notify = async (id, _of, _at, message) => { reports.push({ id, message }); };
const poll = () => require(watcher).checkMerges(notify);
const start = () => require(watcher).watchMerge("chat", lead, target);

beforeEach(async () => {
  saved = [];
  reports = [];
  chat = { id: "chat", projectId: lead.projectId, teamId: lead.teamId, worktreePath: lead.task, messages: [{ role: "user", id: "request" }] };
  permissions = { commits: true, prs: true, merge: "ask" };
  archived = busy = false;
  branch = target.branch;
  head = target.head;
  checks = () => "ready";
  await start();
});

for (const mode of ["ask", "allow"]) {
  test("resumes once after restart and passing checks in " + mode + " mode", async () => {
    permissions.merge = mode;
    for (const state of ["pending", "unavailable", "failed"]) {
      checks = () => state;
      await poll();
    }
    delete require.cache[watcher];
    chat.messages.push({ role: "user", app: true, id: "background" });
    checks = (task, pr) => {
      assert.equal(task, lead.task);
      assert.deepEqual(pr, target);
      return "ready";
    };
    busy = true;
    await poll();
    assert.equal(reports.length, 0);
    busy = false;
    await poll();
    await poll();
    assert.equal(reports.length, 1);
    assert.equal(reports[0].id, "chat");
    assert.ok(reports[0].message.startsWith("[agent report] Checks passed for PR #15\n"));
    assert.ok(reports[0].message.includes(target.head));
    assert.deepEqual(saved, []);
  });
}

for (const [reason, change] of Object.entries({
  stopped: () => { chat.stopped = { at: 1 }; },
  archived: () => { archived = true; },
  replaced: () => { chat.conversationId = "replacement"; },
  moved: () => { chat.worktreePath = "/other"; },
  disabled: () => { permissions.prs = false; },
  expired: () => { saved[0].until = 0; },
  head: () => { head = "b".repeat(40); },
  branch: () => { branch = "other"; },
  input: () => { chat.messages.push({ role: "user", id: "new" }); },
  queued: () => { chat.steers = [{ text: "wait" }]; },
  retargeted: () => { checks = () => "changed"; },
})) {
  test("drops the watch without waking the chat when " + reason, async () => {
    change();
    await poll();
    assert.deepEqual(saved, []);
    assert.deepEqual(reports, []);
  });
}

test("checks permissions again after waiting for GitHub", async () => {
  checks = () => {
    permissions.commits = false;
    return "ready";
  };
  await poll();
  assert.deepEqual(saved, []);
  assert.deepEqual(reports, []);
});

test("a canceled or replaced watch cannot fire when its result arrives late", async () => {
  checks = async () => {
    await start();
    return "ready";
  };
  await poll();
  assert.equal(saved.length, 1);
  checks = async () => {
    await require(watcher).cancelMerge("chat");
    return "ready";
  };
  await poll();
  assert.deepEqual(saved, []);
  assert.deepEqual(reports, []);
});
