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
mock("data", { store: { dir, thread: async () => ({ ...thread }), whole: async () => ({ ...thread }), versionOf: () => 0, threads: async () => [thread], layout: async () => ({ branches: {} }), projects: async () => [{ id: "checkout", path: "/shop" }] } });
mock("cloud", { cloudSession: () => session });
mock("children", { exec: async () => ({ stdout: "https://" + projects[0].repo }) });
mock("backgroundChats", { runningSubagents: () => ({}) });
const calls = [];
mock("ai", {
  aiSettings: async () => ({ models: [{ id: "default-memory" }, { id: "project-memory" }] }),
  projectEnv: async () => ({}),
  quickAsk: async (_system, _prompt, _timeout, task) => {
    calls.push(task.model);
    return JSON.stringify({ memories: [{ name: "Setup", content: "Shared result" }, { name: "Cache", content: "Local cache" }] });
  },
});
mock("account", { ok: ({ data, error }) => { if (error) throw Error(error.message); return data; } });
mock("git", {});
mock("github", {});
require("../dist/main/chatSettings").keepSettingsIn(path.join(dir, "chat-settings.json"));
const { keepTeamProjects } = require("../dist/main/teamProjects");
const { sendShared } = require("../dist/main/cloudSync");
const { memoryHandlers: api, memoriesForThread, automaticMemories } = require("../dist/main/memories");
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

test("project memory cache, Realtime changes and scoped writes", async (t) => {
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
  assert.deepEqual(Object.keys(api).sort(), ["getMemorySettings", "setMemorySettings", "viewMemories"]);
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
  fake.db.memories.push(remote);
  channel.change("INSERT", remote);
  await until(() => all().includes("Details new") && fs.existsSync(path.join(opened, "Jo", "Entry new.md")));
  assert.equal((await read()).length, 2);
  remote.content = "Revised";
  channel.change("UPDATE", remote);
  await until(() => all().includes("Revised"));
  assert.equal((await read()).find((m) => m.id === remote.id).content, remote.content);
  fake.db.memories.pop();
  channel.change("DELETE", remote);
  await until(() => !all().includes("Revised") && !fs.existsSync(path.join(opened, "Jo", "Entry new.md")));
  assert.equal((await read()).length, 1);
  channel.status("CLOSED");
  fake.db.memories[0].content = "During disconnect";
  channel.status("SUBSCRIBED");
  assert.equal((await read())[0].content, "During disconnect");

  await assert.rejects(api.viewMemories({ ...scope, userId: "peer" }), /team/);
  await assert.rejects(api.viewMemories({ ...scope, projectId: "c" }), /GitHub/);
  thread.role = "background";
  await assert.rejects(automaticMemories("chat"), /main chat/);
  delete thread.role;

  // Local defaults and overrides are independent. Disabling extraction still permits reads.
  assert.deepEqual(await api.getMemorySettings(null), { enabled: true, model: null });
  assert.deepEqual(await api.getMemorySettings(scope), {});
  await assert.rejects(api.setMemorySettings({ ...scope, userId: "peer" }, { enabled: true }), /team/);
  await assert.rejects(api.setMemorySettings(null, { model: "missing" }), /Unknown memory model/);
  await api.setMemorySettings(null, { enabled: false, model: "default-memory" });
  assert.equal(await automaticMemories("chat"), null);
  assert.equal((await read()).length, 1);
  assert.equal(fake.db.memory_preferences.length, 0);
  await api.setMemorySettings(scope, { enabled: true });
  assert.equal((await automaticMemories("chat")).model, "default-memory");
  await api.setMemorySettings(scope, { enabled: true, model: null });
  assert.equal((await automaticMemories("chat")).model, null);
  await api.setMemorySettings(scope, {});
  assert.equal(await automaticMemories("chat"), null);
  await api.setMemorySettings(null, { enabled: true, model: "default-memory" });
  await api.setMemorySettings(scope, { model: "project-memory" });
  assert.deepEqual(await api.getMemorySettings({ ...scope, projectId: "a" }), { model: "project-memory" });
  assert.deepEqual(await api.getMemorySettings({ ...scope, projectId: "b" }), {});
  const auto = await automaticMemories("chat");
  assert.equal(fake.db.memory_preferences.length, 1);
  // Exercise the same completion path as the cloud sync loop. The first upload above saw this task in progress.
  thread.messages = [
    { id: "request", role: "user", text: "How is the shop configured?", createdAt: Date.now() },
    { id: "answer", role: "assistant", text: "Shared result", createdAt: Date.now(), finished: true },
  ];
  await sendShared(session, { replying: () => [] });
  assert.deepEqual(calls, []);
  thread.doneAt = Date.now();
  await sendShared(session, { replying: () => [] });
  await until(() => all().includes("Shared result") && all().includes("Local cache"));
  assert.deepEqual(calls, ["project-memory"]);
  assert.equal(fake.requests.filter((r) => r === "POST memories").length, 1);
  const generated = (await read()).find((m) => m.sourceTaskId === "chat" && m.name === "Setup");
  assert.equal(generated.origin, "automatic");
  await auto.save({ content: "Improved", previous: generated });
  const revised = (await read()).find((m) => m.id === generated.id);
  assert.equal(revised.author, "Lee");
  assert.equal(revised.version, 2);
  assert.equal(revised.content, "Improved");
  await assert.rejects(auto.save({ content: "Stale", previous: generated }), /latest/);
  await assert.rejects(auto.save({ add: [{ name: "Two\nlines", content: "Invalid" }] }), /single line/);
  await auto.save({ content: "Wrong author", previous: (await read()).find((m) => m.id === "first") });
  assert.equal((await read()).find((m) => m.id === "first").content, "During disconnect");
  assert.equal((await read()).length, 3);
  assert.equal((await read()).find((m) => m.name === "Cache").version, 1);
  await api.setMemorySettings(scope, { enabled: false });
  assert.equal(await auto.stillEnabled(), false);
  await auto.save({ add: [{ name: "Disabled", content: "In flight" }] });
  assert.equal((await read()).length, 3);
  assert.equal(await automaticMemories("chat"), null);
  thread.visibility = "private";
  await assert.rejects(automaticMemories("chat"), /team/);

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
