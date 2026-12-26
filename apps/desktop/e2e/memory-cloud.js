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
// Its chat listed (here, whole), and read whole as it's sent; its version unknown, so it's read every round.
// The background agent's own chat has no visibility: it writes on behalf of its parent.
const chat = async (id) => id === "agent" ? { ...thread, id, role: "background", parentId: thread.id, visibility: undefined } : { ...thread };
mock("data", { store: {
  dir, thread: chat, info: chat, whole: chat, versionOf: () => 0, threads: async () => [thread],
  layout: async () => ({ branches: {} }), projects: async () => [{ id: "checkout", path: "/shop" }],
} });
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
const { memoryHandlers: api, memoriesForThread, writeMemory, deleteMemory, moveUp } = require("../dist/main/memories");
const { localMemories } = require("../dist/main/localMemories");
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

async function checkLocalWrites(fake) {
  const shared = session.shared;
  session.shared = [];
  const before = fake.requests.length;
  assert.deepEqual(await memoriesForThread("chat"), []);
  const made = await writeMemory("agent", { name: "Local", content: "Here only" }, null);
  assert.match(made.id, /^local-/);
  assert.deepEqual([made.mine, made.origin, made.sourceTaskId, made.version], [true, "manual", "chat", 1]);
  const changed = await writeMemory("chat", { id: made.id, name: "On disk", content: "Revised here" }, null);
  assert.deepEqual([changed.name, changed.content, changed.version], ["On disk", "Revised here", 2]);
  const extra = await writeMemory("chat", { name: "Short", content: "Discard" });
  assert.equal((await deleteMemory("agent", extra.id)).name, "Short");
  assert.deepEqual(await memoriesForThread("chat"), [changed]);
  await api.viewMemories({ teamId: null, userId: null, projectId: "checkout" });
  assert.equal(opened, path.join(dir, "memories", "local", "checkout"));
  assert.match(fs.readFileSync(path.join(opened, "On disk.md"), "utf8"), /Revised here/);
  assert.equal(fake.requests.length, before, "no reads or writes on the server before sharing");

  // A turn started here cannot suddenly publish to a team. Only the root's upload moves its agents' memories.
  session.shared = shared;
  await assert.rejects(writeMemory("chat", { name: "Late", content: "Only here" }, null), /team/);
  await assert.rejects(deleteMemory("chat", made.id, null), /team/);
  const project = { team: "one", id: "a", here: "checkout" };
  await moveUp(session, project, "agent");
  assert.equal((await localMemories("checkout")).length, 1);
  await moveUp(session, project, "chat");
  assert.deepEqual(await localMemories("checkout"), []);
  const moved = (await memoriesForThread("chat")).find((m) => m.name === changed.name);
  assert.deepEqual([moved.content, moved.author, moved.origin, moved.sourceTaskId], ["Revised here", "Lee", "manual", null]);
  assert.notEqual(moved.id, made.id);
  assert.equal((await deleteMemory("chat", moved.id)).name, changed.name);

  // One named as another of yours there stays here. The rest go, then it's thrown, for the sync to ask ever less often.
  session.shared = [];
  await writeMemory("chat", { name: "setup notes", content: "Another" }, null);
  await writeMemory("chat", { name: "Goes up", content: "After it" }, null);
  session.shared = shared;
  await assert.rejects(moveUp(session, project, "chat"), /Duplicate memory/);
  const [left, ...others] = await localMemories("checkout");
  assert.deepEqual([left.name, others], ["setup notes", []]);
  const gone = (await memoriesForThread("chat")).find((m) => m.name === "Goes up");
  assert.doesNotMatch(gone.id, /^local-/);
  for (const { id } of [left, gone]) await deleteMemory("chat", id);
  assert.equal((await memoriesForThread("chat")).length, 3);
}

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
  session = { client, device: thread.deviceId, current: "one", me: { id: "me", name: "Lee" }, teams: [{ id: "one" }, { id: "two" }], shared: ["one", "two"] };
  thread.messages = [{
    id: "message", role: "assistant", createdAt: Date.now(), text: "", parts: [
      { type: "tool-update_memory", input: { name: "declined draft" }, state: "output-error", errorText: "rejected" },
      { type: "dynamic-tool", toolName: "read_memory", output: "deleted body" },
    ],
  }];
  const draft = { type: "tool-create_memory", state: "input-streaming", input: { content: "unapproved draft" } };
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
  // A folder for each teammate, their memories in it, a file each (the user's call, Dec 19: "memory folder with a subfolder
  // per person"), and a README saying so.
  const target = path.join(opened, "Jo", "Entry first.md");
  const text = () => fs.readFileSync(target, "utf8");
  /** Every file the opened folder holds: its path in it, then its text. */
  const all = () =>
    fs.readdirSync(opened, { recursive: true }).filter((f) => fs.statSync(path.join(opened, f)).isFile()).sort().map((f) => `${f}\n${fs.readFileSync(path.join(opened, f), "utf8")}`).join("\n");
  assert.match(text(), /^# Entry first\n\nJo · \w+ · .*\n\nDetails first\n$/);
  assert.match(fs.readFileSync(path.join(opened, "README.md"), "utf8"), /A folder for each teammate/);
  assert.doesNotMatch(all(), /other-team|other-project/);
  assert.equal(fs.statSync(target).mode & 0o777, 0o600);
  fs.writeFileSync(target, "local changes");
  assert.equal((await read())[0].content, "Details first");
  await api.viewMemories(scope);
  assert.match(text(), /Details first/);
  const remote = note("new");
  // Watch the synced path, not temporary files that can vanish between listing and reading the folder.
  const remoteFile = path.join(opened, "Jo", "Entry new.md");
  fake.db.memories.push(remote);
  channel.change("INSERT", remote);
  await until(() => fs.existsSync(remoteFile) && fs.readFileSync(remoteFile, "utf8").includes("Details new"));
  assert.equal((await read()).length, 2);
  remote.content = "Revised";
  channel.change("UPDATE", remote);
  await until(() => fs.readFileSync(remoteFile, "utf8").includes("Revised"));
  assert.equal((await read()).find((m) => m.id === remote.id).content, remote.content);
  fake.db.memories.pop();
  channel.change("DELETE", remote);
  await until(() => !fs.existsSync(remoteFile));
  assert.equal((await read()).length, 1);
  assert.doesNotMatch(all(), /Revised/);
  channel.status("CLOSED");
  fake.db.memories[0].content = "During disconnect";
  channel.status("SUBSCRIBED");
  assert.equal((await read())[0].content, "During disconnect");

  await assert.rejects(api.viewMemories({ ...scope, userId: "peer" }), /team/);
  await assert.rejects(api.viewMemories({ ...scope, projectId: "c" }), /GitHub/);

  // The agent's own writes, as this account: no task, opt-in or setting.
  const made = await writeMemory("chat", { name: "Setup", content: " Shared result " });
  assert.deepEqual([made.author, made.mine, made.origin, made.version, made.content, made.sourceTaskId], ["Lee", true, "manual", 1, "Shared result", null]);
  const mine = (name) => path.join(opened, "Lee", name + ".md");
  assert.match(fs.readFileSync(mine("Setup"), "utf8"), /Shared result/);
  await assert.rejects(writeMemory("chat", { name: "SETUP", content: "Again" }), /already have a memory named "Setup"/);
  await assert.rejects(writeMemory("chat", { name: "Two\nlines", content: "Invalid" }), /single line/);
  const revised = await writeMemory("chat", { id: made.id, content: "Improved" });
  assert.deepEqual([revised.author, revised.name, revised.content, revised.version], ["Lee", "Setup", "Improved", 2]);
  const renamed = await writeMemory("chat", { id: made.id, name: "Setup notes", content: "Improved" });
  assert.deepEqual([renamed.name, renamed.version], ["Setup notes", 3]);
  assert.equal(fs.existsSync(mine("Setup")), false);
  assert.match(fs.readFileSync(mine("Setup notes"), "utf8"), /Improved/);
  // A revision is checked against the version read: another device's edit, not yet seen here, wins.
  fake.db.memories.find((m) => m.id === made.id).version += 1;
  await assert.rejects(writeMemory("chat", { id: made.id, content: "Stale" }), /latest/);
  await assert.rejects(writeMemory("chat", { id: "first", content: "Not mine" }), /your own/);
  await assert.rejects(writeMemory("chat", { id: "missing", content: "Nowhere" }), /No memory/);
  assert.equal((await read()).find((m) => m.id === "first").content, "During disconnect");
  // A task's agents write too, unless its owner has switched the task to Just me since they started.
  const agentNote = await writeMemory("agent", { name: "Cache", content: "Local cache" });
  await assert.rejects(writeMemory("chat", { id: made.id, name: "CACHE", content: "Collision" }), /already have a memory named "Cache"/);
  thread.visibility = "private";
  assert.ok((await read()).some((m) => m.id === agentNote.id));
  for (const id of ["chat", "agent"]) {
    await assert.rejects(writeMemory(id, { name: "Private", content: "Never shared" }), /team/);
    await assert.rejects(writeMemory(id, { id: agentNote.id, content: "Private edit" }), /team/);
    await assert.rejects(deleteMemory(id, agentNote.id), /team/);
  }
  thread.visibility = "shared";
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
  assert.match(fs.readFileSync(mine("Scratch"), "utf8"), /Short-lived/);
  assert.equal((await deleteMemory("chat", cache.id)).name, "Scratch");
  await until(() => !fs.existsSync(mine("Scratch")));
  assert.ok(!(await read()).some((m) => m.id === cache.id));
  assert.equal((await read()).length, 3);
  await checkLocalWrites(fake);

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
  assert.match(all(), /other-team/);
  assert.equal(fs.existsSync(target), false);
  await assert.rejects(memoriesForThread("chat"), /team/);
  const before = reads();
  old.status("SUBSCRIBED");
  old.change("INSERT", note("late"));
  assert.equal(reads(), before);
});
