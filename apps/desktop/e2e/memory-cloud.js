// Use the real Supabase client against Void's local PostgREST stand-in. Drive socket events explicitly so
// disconnects, late events and an update midway through a paginated read are deterministic. No Git or model.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createClient } = require("@supabase/supabase-js");
const { fakeCloud } = require("./fakes/cloud");

const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { TMP } = require("./lib/scratch");
const dir = fs.mkdtempSync(path.join(TMP, "memory-cloud-"));
let opened;
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: {
  shell: { openPath: async (folder) => { opened = folder; return ""; } },
} };

async function until(check) {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await delay(20);
  }
  assert.ok(check(), "local memory snapshot did not sync");
}

let session;
const thread = { id: "chat", title: "Sharing", createdAt: Date.now(), worktreePath: null, teamId: "one", deviceId: "desktop", projectId: "checkout", creator: { id: "me" }, visibility: "shared", messages: [] };
const scope = { teamId: "one", userId: "me", projectId: "checkout" };
const projects = [
  { id: "a", org_id: "one", repo: "github.com/acme/shop" },
  { id: "b", org_id: "one", repo: "github.com/acme/blog" },
  { id: "c", org_id: "two", repo: "github.com/acme/shop" },
];
function mock(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
mock("ipc", {});
mock("analytics", { installId: () => thread.deviceId });
mock("data", { store: { dir, thread: async () => ({ ...thread }), threads: async () => [thread], layout: async () => ({ branches: {} }), projects: async () => [{ id: "checkout", path: "/shop" }] } });
mock("cloud", { cloudSession: () => session });
mock("children", { exec: async () => ({ stdout: "https://" + projects[0].repo }) });
mock("backgroundChats", { runningSubagents: () => ({}) });
mock("ai", {});
mock("account", { ok: ({ data, error }) => { if (error) throw Error(error.message); return data; } });
mock("git", {});
mock("github", {});
require("../dist/main/chatSettings").keepSettingsIn(path.join(dir, "chat-settings.json"));
const { keepTeamProjects } = require("../dist/main/teamProjects");
const { sendShared } = require("../dist/main/cloudSync");
const { memoryHandlers: api, memoriesForThread, writeMemory, deleteMemory } = require("../dist/main/memories");
const { clearMemoryCache } = require("../dist/main/memoryCache");

function socket() {
  const handlers = new Map();
  return {
    on(kind, spec, fn) {
      assert.equal(kind, "postgres_changes");
      assert.equal(spec.table, "memories");
      if (spec.event === "DELETE") assert.equal(spec.filter, undefined);
      else assert.equal(spec.filter, "org_id=eq." + session.current);
      handlers.set(spec.event, fn);
      return this;
    },
    subscribe(fn) { this.status = fn; fn("SUBSCRIBED"); return this; },
    change(event, row) { handlers.get(event)(event === "DELETE" ? { old: { id: row.id } } : { new: row }); },
  };
}
const stamp = "2026-12-01T00:00:00Z";
const note = (id, project_id = "a", org_id = "one") => ({
  id, project_id, org_id, name: "Entry " + id, content: "Details " + id, created_by: "peer", version: 1,
  created_at: stamp, updated_at: stamp, origin: "manual", source_task_id: null,
});

test("project memory cache, Realtime changes and the agent's writes", async (t) => {
  const fake = await fakeCloud({
    projects,
    profiles: [{ id: "me", display_name: "Lee" }, { id: "peer", display_name: "Jo" }],
    org_members: [{ user_id: "me", org_id: "one" }, { user_id: "me", org_id: "two" }, { user_id: "peer", org_id: "one" }],
    memories: [note("first"), note("other-project", "b"), note("other-team", "c", "two")],
  });
  t.after(() => { clearMemoryCache(); fake.close(); });
  keepTeamProjects(projects.map((p) => ({ ...p, removed_at: null })));
  let channel;
  let onRead;
  const token = "test." + Buffer.from(JSON.stringify({ sub: "me" })).toString("base64url") + ".test";
  const client = createClient(fake.url, "test", {
    accessToken: async () => token,
    global: { fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (String(url).includes("/memories?") && init.method === "GET" && onRead) {
        const captured = onRead;
        onRead = null;
        captured();
      }
      return response;
    } },
  });
  client.channel = () => (channel = socket());
  client.removeChannel = async (old) => { old.removed = true; };
  session = { client, device: thread.deviceId, current: "one", me: { id: "me", name: "Lee" }, teams: [{ id: "one" }, { id: "two" }] };
  thread.messages = [{
    id: "message", role: "assistant", createdAt: Date.now(), text: "", parts: [
      { type: "tool-update_memory", input: { name: "declined draft" }, state: "output-error", errorText: "rejected" },
      { type: "dynamic-tool", toolName: "read_memory", output: "deleted body" },
    ],
  }];
  const draft = { type: "tool-add_memory", state: "input-streaming", input: { content: "unapproved draft" } };
  await sendShared(session, { replying: () => [thread.id], liveReply: () => ({ id: "live", role: "assistant", parts: [draft] }) });
  assert.equal(fake.db.task_chats.length, 1, "the chat itself was shared");
  assert.deepEqual(fake.db.messages, [], "tool-only live and saved replies leave no shared row");
  const read = () => memoriesForThread(thread.id);
  const reads = () => fake.requests.filter((r) => r === "GET memories").length;

  const [rows, same] = await Promise.all([read(), memoriesForThread("chat")]);
  assert.deepEqual(rows, same);
  assert.deepEqual(rows.map((m) => [m.id, m.author, m.mine]), [["first", "Jo", false]]);
  assert.equal(reads(), 1);
  await read();
  assert.equal(reads(), 1);
  assert.deepEqual(Object.keys(api), ["viewMemories"]);
  await api.viewMemories(scope);
  assert.equal(opened, path.join(dir, "memories", "me", "one", "a"));
  const target = path.join(opened, "Project memories.txt");
  const text = () => fs.readFileSync(target, "utf8");
  assert.match(text(), /Entry first\nJo · .*\nDetails first/);
  assert.doesNotMatch(text(), /other-team|other-project/);
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  fs.writeFileSync(target, "local changes");
  assert.equal((await read())[0].content, "Details first");
  await api.viewMemories(scope);
  assert.match(text(), /Details first/);
  const remote = note("new");
  fake.db.memories.push(remote);
  channel.change("INSERT", remote);
  await until(() => text().includes("Details new"));
  assert.equal((await read()).length, 2);
  remote.content = "Revised";
  channel.change("UPDATE", remote);
  await until(() => text().includes("Revised"));
  assert.equal((await read()).find((m) => m.id === remote.id).content, remote.content);
  fake.db.memories.pop();
  channel.change("DELETE", remote);
  await until(() => !text().includes("Revised"));
  assert.equal((await read()).length, 1);
  channel.status("CLOSED");
  fake.db.memories[0].content = "During disconnect";
  channel.status("SUBSCRIBED");
  assert.equal((await read())[0].content, "During disconnect");

  await assert.rejects(api.viewMemories({ ...scope, userId: "peer" }), /team/);
  await assert.rejects(api.viewMemories({ ...scope, projectId: "c" }), /GitHub/);

  // The agent's own writes, as this account: no task, opt-in or setting.
  const made = await writeMemory("chat", { name: "Setup", content: " Shared result " });
  assert.deepEqual([made.author, made.mine, made.origin, made.version, made.content, made.sourceTaskId], ["Lee", true, "manual", 1, "Shared result", null]);
  await until(() => text().includes("Shared result"));
  await assert.rejects(writeMemory("chat", { name: "SETUP", content: "Again" }), /already have a memory named "Setup"/);
  await assert.rejects(writeMemory("chat", { name: "Two\nlines", content: "Invalid" }), /single line/);
  const revised = await writeMemory("chat", { id: made.id, content: "Improved" });
  assert.deepEqual([revised.name, revised.content, revised.version], ["Setup", "Improved", 2]);
  const renamed = await writeMemory("chat", { id: made.id, name: "Setup notes", content: "Improved" });
  assert.deepEqual([renamed.name, renamed.version], ["Setup notes", 3]);
  // A revision is checked against the version read: another device's edit, not yet seen here, wins.
  fake.db.memories.find((m) => m.id === made.id).version += 1;
  await assert.rejects(writeMemory("chat", { id: made.id, content: "Stale" }), /latest/);
  await assert.rejects(writeMemory("chat", { id: "first", content: "Not mine" }), /your own/);
  await assert.rejects(writeMemory("chat", { id: "missing", content: "Nowhere" }), /No memory/);
  assert.equal((await read()).find((m) => m.id === "first").content, "During disconnect");
  // A task's agents and background agents write too; a teammate's chat or a review can't.
  thread.role = "background";
  await writeMemory("chat", { name: "Cache", content: "Local cache" });
  thread.role = "reviewer";
  await assert.rejects(writeMemory("chat", { name: "Review", content: "Hidden" }), /team/);
  delete thread.role;
  thread.creator = { id: "peer" };
  await assert.rejects(writeMemory("chat", { name: "Theirs", content: "Not my chat" }), /team/);
  thread.creator = { id: "me" };
  assert.equal((await read()).length, 3);
  assert.equal(fake.requests.filter((r) => r === "POST memories").length, 2);
  // Deleting: only your own, only at the version read; the mirror follows.
  await assert.rejects(deleteMemory("chat", "first"), /delete your own/);
  await assert.rejects(deleteMemory("chat", "missing"), /No memory/);
  await read();
  fake.db.memories.find((m) => m.id === made.id).version += 1;
  await assert.rejects(deleteMemory("chat", made.id), /latest/, "an edit not yet seen here survives");
  assert.ok((await read()).some((m) => m.id === made.id));
  const cache = await writeMemory("chat", { name: "Scratch", content: "Short-lived" });
  await until(() => text().includes("Short-lived"));
  assert.equal((await deleteMemory("chat", cache.id)).name, "Scratch");
  await until(() => !text().includes("Short-lived"));
  assert.ok(!(await read()).some((m) => m.id === cache.id));
  assert.equal((await read()).length, 3);

  fake.db.memories.push(...Array.from({ length: 501 }, (_, i) => note("batch-" + i)));
  channel.status("SUBSCRIBED");
  onRead = () => {
    fake.db.memories.push(note("0000"));
    channel.change("INSERT", note("0000"));
  };
  const many = await read();
  assert.equal(many.length, 505);
  assert.equal(new Set(many.map((m) => m.id)).size, many.length);
  assert.ok(many.some((m) => m.id === "0000"));

  const old = channel;
  channel.status("SUBSCRIBED");
  onRead = () => { session.current = "two"; clearMemoryCache(); };
  await assert.rejects(read(), /team/);
  assert.ok(old.removed);
  await api.viewMemories({ ...scope, teamId: "two" });
  assert.equal(opened, path.join(dir, "memories", "me", "two", "c"));
  assert.match(fs.readFileSync(path.join(opened, "Project memories.txt"), "utf8"), /other-team/);
  assert.equal(fs.existsSync(target), false);
  await assert.rejects(memoriesForThread("chat"), /team/);
  const before = reads();
  old.status("SUBSCRIBED");
  old.change("INSERT", note("late"));
  assert.equal(reads(), before);
});
