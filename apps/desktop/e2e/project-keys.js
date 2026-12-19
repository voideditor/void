// The real request pipeline, main-process storage and Supabase client against an isolated fake team.
// Usage: node e2e/project-keys.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createClient } = require("@supabase/supabase-js");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");
const dir = fs.mkdtempSync(path.join(TMP, "project-keys-"));

function mock(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}

const teamId = "team";
const scope = { teamId, projectId: "shop", userId: "me" };
const thread = { id: "chat", projectId: "local", teamId, creator: { id: "me" } };
const projects = [
  { id: "shop", org_id: teamId, repo: "github.com/test/shop", name: "Shop" },
  { id: "other", org_id: teamId, repo: "github.com/test/other" },
  { id: "another", org_id: "second", repo: "github.com/test/shop" },
].map((row) => ({ ...row, removed_at: null }));
let session;
let repo = projects[0].repo;
mock("data", { store: { thread: async () => thread, projects: async () => [{ id: "local", detachedRepo: repo }] } });
mock("cloud", { cloudSession: () => session });
mock("cloudSync", { projectRepo: (p) => Promise.resolve(p.detachedRepo) });
mock("git", {});
mock("github", {});
// Spawn only the current Node binary with the test environment. No interactive shell or inherited credentials.
mock("shellEnv", { shellEnv: async () => ({}), commandLine: (script) => [process.execPath, ["-e", script]] });
mock("runaway", { watch: () => ({ ended() {}, alive: () => false }) });
const { commandTask, run, startTask, taskOutput, workLog } = require("../dist/main/tasks");
const { keepTeamProjects } = require("../dist/main/teamProjects");
const { keyHandlers, projectKeys } = require("../dist/main/projectKeys");
const { userTools } = require("../dist/main/agent/user");
const { ask, answerRequest, pendingRequests } = require("../dist/main/requests");
const { EnvVars } = require("../dist/main/envVars");
const { fakeEncryptor } = require("../dist/main/secrets");
const { canShareKey } = require("../dist/shared/keys");
const local = new EnvVars(path.join(dir, "env-vars.json"), fakeEncryptor);
const noop = () => {};
const api = keyHandlers(local, noop);
const access = () => projectKeys(thread, local, noop);
const key = "STRIPE_TEST_KEY";
const value = "synthetic-shared-one";
const another = "synthetic-new-value";

test("project key suggestions, consent, movement and access", async (t) => {
  const fake = await fakeCloud({
    projects, org_members: [
      { org_id: teamId, user_id: "me", role: "owner" }, { org_id: "second", user_id: "me" }, { org_id: teamId, user_id: "peer", role: "member" },
    ],
  });
  t.after(() => fake.close());
  function signIn(id) {
    const token = "test." + Buffer.from(JSON.stringify({ sub: id })).toString("base64url") + ".test";
    const client = createClient(fake.url, "test", { accessToken: async () => token });
    session = { me: { id }, current: teamId, teams: [{ id: teamId, name: "Studio" }, { id: "second", name: "Another" }], client };
    thread.creator = { id };
  }
  keepTeamProjects(projects);
  signIn("me");
  const reply = async (suggested, answer, replace = false, spec = false) => {
    const call = userTools({
      cwd: dir, env: await access(), spec, specItems: async () => [{ id: 1 }],
      ask: (id, request) => {
        assert.equal(request.scope, suggested);
        assert.equal(request.team, "Studio");
        const waiting = ask({ ...request, id, threadId: thread.id }, new AbortController().signal, noop);
        assert.ok(!JSON.stringify(pendingRequests()).includes(value));
        answerRequest(id, answer);
        return waiting;
      },
    }).ask_user_env_var;
    const fields = { name: key, reason: "Tests", scope: suggested, replace, ...(spec ? { id: 1 } : {}) };
    return call.execute(call.inputSchema.parse(fields), { toolCallId: "request" });
  };

  await assert.rejects(reply("shared", null));
  await assert.rejects(reply("shared", { value }));
  assert.deepEqual(await local.names("local"), []);
  assert.deepEqual(await reply("shared", { value, scope: "local" }), { name: key, set: true });
  assert.deepEqual(fake.db.projectKeys, []);
  assert.equal((await reply("shared", { value, scope: "shared" })).note, "It was already set.");
  assert.deepEqual(fake.db.projectKeys, []);
  assert.equal(await local.value("local", key), value);

  // A failed upload leaves the original in place. Server diagnostics cannot echo its contents to the renderer.
  const move = (version = null) => api.changeKeyScope("local", scope, key, version);
  fake.refusing["rpc/save_project_key"] = value;
  await assert.rejects(move(), (err) => !err.message.includes(value));
  assert.equal(await local.value("local", key), value);
  delete fake.refusing["rpc/save_project_key"];
  await move();
  assert.deepEqual(await local.names("local"), []);
  assert.equal(fake.db.projectKeys[0].value, value);
  const [row] = await api.teamKeys(teamId, "me");
  assert.deepEqual(row, { projectId: "shop", name: key, version: fake.db.projectKeys[0].version });
  assert.deepEqual(await (await access()).values(), { [key]: value });
  await move(row.version);
  assert.equal(await local.value("local", key), value);
  assert.deepEqual(fake.db.projectKeys, []);

  // A shared spec answer overrides a Local suggestion. Each replacement pins its own version.
  assert.deepEqual(await reply("local", { scope: "shared", value }, true, true), { name: key, set: true });
  const old = await (await access()).request(key, "shared", true);
  await reply("shared", { scope: "shared", value: another }, true);
  await assert.rejects(old.save(value, "shared"));
  assert.deepEqual(await (await access()).values(), { [key]: another });
  assert.deepEqual(await local.names("local"), []);
  assert.ok(!fs.readFileSync(path.join(dir, "env-vars.json"), "utf8").includes(Buffer.from(another).toString("base64")));

  // A team or project change while the user answers must never redirect a key.
  const turn = await access();
  const pending = await turn.request("TEST_TOKEN", "shared", false);
  session.current = "second";
  await assert.rejects(pending.save(value, "shared"));
  assert.deepEqual(await turn.values(), {});
  session.current = teamId;
  repo = projects[1].repo;
  await assert.rejects(pending.save(value, "shared"));
  assert.deepEqual(await turn.values(), {});
  repo = projects[0].repo;
  assert.equal(fake.db.projectKeys.length, 1);
  for (const name of ["NODE_OPTIONS", "BASH_ENV", "PATH", "LD_PRELOAD"]) {
    assert.equal(canShareKey(name), false);
    const prompt = await turn.request(name, "shared", false);
    assert.deepEqual(prompt.options, { scope: "local" });
    await assert.rejects(prompt.save(value, "shared"));
  }

  // Any member can use, override, change, or delete a shared project key.
  signIn("peer");
  const peer = await access();
  assert.deepEqual(await peer.values(), { [key]: another });
  const vars = await peer.values();
  const script = "process.stdout.write(process.env.STRIPE_TEST_KEY)";
  const foreground = await run(script, dir, 5000, new AbortController().signal, vars);
  assert.equal(foreground.output, "[" + key + "]");
  const task = await startTask(script, dir, thread.id, { env: vars, toolCallId: "test" });
  delete vars[key];
  await commandTask(task).done;
  assert.equal((await taskOutput(task, thread.id, 0)).output, "[" + key + "]");
  assert.equal(workLog(thread.id, task).output, "[" + key + "]");
  const previous = fake.db.projectKeys[0].version;
  await reply("shared", { scope: "shared", value }, true);
  assert.deepEqual(await peer.values(), { [key]: value });
  await reply("shared", { scope: "shared", value: another }, true);
  const version = fake.db.projectKeys[0].version;
  assert.notEqual(version, previous);
  const peerScope = { ...scope, userId: "peer" };
  await api.changeKeyScope("local", peerScope, key, version);
  assert.equal(await local.value("local", key), another);
  assert.deepEqual(fake.db.projectKeys, []);
  await api.changeKeyScope("local", peerScope, key, null);
  assert.deepEqual(await local.names("local"), []);
  await assert.rejects(api.removeTeamKey(peerScope, key, version));
  const override = await peer.request(key, "shared", true);
  assert.deepEqual(override.options, { scope: "shared", team: "Studio" });
  await override.save(value, "local");
  assert.deepEqual(await peer.values(), { [key]: value });
  await api.removeEnvVar("local", key);
  assert.deepEqual(await peer.values(), { [key]: another });
  const current = fake.db.projectKeys[0].version;
  // Legacy clients can hide a project. Any member can revoke the inactive keys.
  const removed = await session.client.rpc("remove_team_project", { p_org: teamId, p_project: "shop" });
  assert.equal(removed.error, null);
  keepTeamProjects(fake.db.projects);
  assert.deepEqual(await peer.values(), {});
  assert.equal((await api.teamKeys(teamId, "peer"))[0].removedProject, "Shop");
  signIn("me");
  assert.deepEqual(await (await access()).values(), {});
  assert.equal((await api.teamKeys(teamId, "me"))[0].removedProject, "Shop");
  assert.equal(fake.db.projectKeys[0].version, current);
  fake.db.projects.find((p) => p.id === "shop").removed_at = null;
  keepTeamProjects(fake.db.projects);
  signIn("peer");
  assert.deepEqual(await (await access()).values(), { [key]: another });

  // A key survives its contributor leaving or being removed. Their old session immediately loses access.
  assert.equal((await session.client.rpc("leave_org", { org: teamId })).error, null);
  assert.deepEqual(await peer.values(), {});
  await assert.rejects(api.teamKeys(teamId, "peer"));
  signIn("me");
  assert.deepEqual(await (await access()).values(), { [key]: another });
  await api.removeTeamKey(scope, key, current);
  assert.deepEqual(await (await access()).values(), {});
  fake.db.org_members.push({ org_id: teamId, user_id: "peer", role: "member" });
  await reply("shared", { scope: "shared", value }, true);
  signIn("peer");
  await api.removeTeamKey(peerScope, key, fake.db.projectKeys[0].version);
  assert.deepEqual(fake.db.projectKeys, []);
  await reply("shared", { scope: "shared", value: another }, true);
  signIn("me");
  assert.equal((await session.client.rpc("remove_member", { org: teamId, person: "peer" })).error, null);
  assert.deepEqual(await (await access()).values(), { [key]: another });
  signIn("peer");
  assert.deepEqual(await peer.values(), {});
  await assert.rejects(api.teamKeys(teamId, "peer"));
  signIn("me");

  // Permanent deletion gives a re-added repository a new identity and invalidates the old keys and scope.
  const deleted = await session.client.rpc("delete_team_project", { p_org: teamId, p_project: "shop" });
  assert.equal(deleted.error, null);
  assert.equal(fake.db.projects.some((p) => p.id === scope.projectId), false);
  assert.equal(fake.db.projectKeys.some((k) => k.project_id === scope.projectId), false);
  const marker = fake.db.projects.find((p) => p.org_id === teamId && p.repo === repo);
  assert.ok(marker.removed_at && marker.deleted_before);
  marker.removed_at = null;
  keepTeamProjects(fake.db.projects);
  assert.deepEqual(await api.teamKeys(teamId, "me"), []);
  assert.deepEqual(await (await access()).values(), {});
  assert.ok((await session.client.rpc("delete_team_project", { p_org: teamId, p_project: "shop" })).error);
  assert.equal(marker.removed_at, null);
});
