// A team project's skills (docs/design.md, Skills): main's skills.ts against the stand-in cloud. Read by name, who changed
// each last; made, its name made a skill's; changed from the version read (a teammate's change since: none saved, said so);
// a name taken, refused; renamed; deleted. Each read synced to a folder: a SKILL.md for each, as Claude Code keeps them, and
// a README, local edits overwritten, another team's not there. Every agent's: their list in its prompt, read_skill. A server
// without the table, said plainly, and agents get none.
// Usage: node e2e/skills-cloud.js (needs the app built)
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createClient } = require("@supabase/supabase-js");
const fs = require("node:fs");
const path = require("node:path");
const { fakeCloud } = require("./fakes/cloud");
const { TMP } = require("./lib/scratch");

const dir = fs.mkdtempSync(path.join(TMP, "skills-cloud-"));
let opened;
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { shell: { openPath: async (folder) => { opened = folder; return ""; } } } };

let session;
const projects = [
  { id: "a", org_id: "one", repo: "github.com/acme/shop" },
  { id: "c", org_id: "two", repo: "github.com/acme/shop" },
];
function mock(name, exports) {
  const id = require.resolve("../dist/main/" + name);
  require.cache[id] = { id, filename: id, loaded: true, exports };
}
mock("ipc", {});
mock("data", { store: { dir, projects: async () => [{ id: "checkout", path: "/shop" }] } });
mock("cloud", { cloudSession: () => session });
mock("children", { exec: async () => ({ stdout: "https://" + projects[0].repo }) });
mock("account", { ok: ({ data, error }) => { if (error) throw Object.assign(Error(error.message), { code: error.code }); return data; } });
mock("git", {});
mock("github", {});
const { keepTeamProjects } = require("../dist/main/teamProjects");
const { skillHandlers: api } = require("../dist/main/skills");
const { skillsPrompt, skillLines, skillTools } = require("../dist/main/agent/skills");

const stamp = "2026-12-01T00:00:00Z";
const skill = (id, org_id, project_id, name, description, content) => ({ id, org_id, project_id, name, description, content, created_by: "peer", updated_by: "peer", version: 1, created_at: stamp, updated_at: stamp });

test("team project skills: the cloud's, every member's to change, synced to a folder, every agent's", async (t) => {
  const fake = await fakeCloud({
    projects,
    profiles: [{ id: "me", display_name: "Lee" }, { id: "peer", display_name: "Jo" }],
    org_members: [{ user_id: "me", org_id: "one" }, { user_id: "me", org_id: "two" }, { user_id: "peer", org_id: "one" }],
    skills: [skill("s1", "one", "a", "ui-review", "Reviewing a change to the UI", "Look at every screen."), skill("s2", "two", "c", "other-team", "", "Not this team's")],
  });
  t.after(() => fake.close());
  keepTeamProjects(projects.map((p) => ({ ...p, removed_at: null })));
  const token = "test." + Buffer.from(JSON.stringify({ sub: "me" })).toString("base64url") + ".test";
  const client = createClient(fake.url, "test", { accessToken: async () => token });
  session = { client, device: "desktop", current: "one", me: { id: "me", name: "Lee" }, teams: [{ id: "one" }, { id: "two" }], shared: ["one", "two"] };
  const scope = { teamId: "one", userId: "me", projectId: "checkout" };

  // Read: the team project's, by name, who changed each last.
  let skills = await api.projectSkills(scope);
  assert.deepEqual(skills.map((s) => [s.name, s.updatedBy, s.version]), [["ui-review", "Jo", 1]]);

  // Made: its name made a skill's, when to use it on one line, by me.
  skills = await api.saveProjectSkill(scope, { name: "Release Notes", description: " Writing\n the notes ", content: "List each change.\n" }, null, null);
  const notes = skills.find((s) => s.name === "release-notes");
  assert.deepEqual([notes?.description, notes?.content, notes?.updatedBy], ["Writing the notes", "List each change.", "Lee"]);

  // Changed from the version read; a teammate's change since: none saved, said so.
  skills = await api.saveProjectSkill(scope, { name: "release-notes", description: "Writing the release notes", content: "Newest first." }, notes.id, notes.version);
  assert.equal(skills.find((s) => s.id === notes.id).version, 2);
  fake.db.skills.find((s) => s.id === notes.id).version = 5;
  await assert.rejects(api.saveProjectSkill(scope, { name: "release-notes", description: "Mine", content: "Mine" }, notes.id, 2), /changed or deleted this skill meanwhile/);
  assert.equal(fake.db.skills.find((s) => s.id === notes.id).description, "Writing the release notes");

  // A name taken: refused. A teammate's renamed: every member's to change.
  await assert.rejects(api.saveProjectSkill(scope, { name: "UI review", description: "", content: "" }, null, null), /a skill with that name already/);
  skills = await api.saveProjectSkill(scope, { name: "UI Check", description: "Reviewing a change to the UI", content: "Look at every screen." }, "s1", 1);
  assert.deepEqual(skills.map((s) => [s.name, s.updatedBy]), [["release-notes", "Lee"], ["ui-check", "Lee"]]);

  // The synced folder: a SKILL.md each, as Claude Code keeps them, a README; renamed, the old one's gone; local edits
  // overwritten; another team's not there.
  await api.viewSkills(scope);
  assert.equal(opened, path.join(dir, "skills", "me", "one", "a"));
  const file = path.join(opened, "ui-check", "SKILL.md");
  assert.equal(fs.readFileSync(file, "utf8"), '---\nname: ui-check\ndescription: "Reviewing a change to the UI"\n---\n\nLook at every screen.\n');
  assert.match(fs.readFileSync(path.join(opened, "README.md"), "utf8"), /Project settings › Skills/);
  assert.deepEqual(fs.readdirSync(opened).sort(), ["README.md", "release-notes", "ui-check"]);
  fs.writeFileSync(file, "local edit");
  await api.viewSkills(scope);
  assert.match(fs.readFileSync(file, "utf8"), /Look at every screen/);

  // Deleted: gone, its folder with it.
  skills = await api.deleteProjectSkill(scope, notes.id);
  assert.deepEqual(skills.map((s) => s.name), ["ui-check"]);
  assert.equal(fs.existsSync(path.join(opened, "release-notes")), false);

  // Every agent's: their list in its prompt, and read_skill; another team's chat, none.
  const thread = { id: "chat", projectId: "checkout", teamId: "one", messages: [] };
  const prompt = await skillsPrompt(thread);
  assert.equal(prompt?.index, "- ui-check: Reviewing a change to the UI");
  assert.match(skillLines({ skills: prompt }).join("\n"), /read it with read_skill and follow it[\s\S]*<project_skills>\n- ui-check: Reviewing a change to the UI\n<\/project_skills>/);
  const { read_skill } = skillTools({ skills: prompt, signal: new AbortController().signal });
  const options = { toolCallId: "call", messages: [] };
  assert.deepEqual(await read_skill.execute({ name: "ui-check" }, options), { name: "ui-check", description: "Reviewing a change to the UI", content: "Look at every screen.", changedBy: "Lee" });
  await assert.rejects(read_skill.execute({ name: "nope" }, options), /No skill named nope/);
  assert.equal(await skillsPrompt({ ...thread, teamId: "two" }), null);

  // A server without the table (the migration not applied): said plainly; agents get none.
  fake.missing.add("skills");
  await assert.rejects(api.projectSkills(scope), /doesn’t keep skills yet/);
  assert.equal(await skillsPrompt(thread), null);
});
