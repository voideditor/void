// A hidden desktop with a stand-in coding agent, no project folder and no external commands on its path.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { _electron: electron } = require("playwright-core");
const { TMP } = require("./scratch");

async function folderless(t, ...flags) {
  const work = fs.mkdtempSync(path.join(TMP, "folderless-"));
  const home = path.join(work, "home");
  const data = path.join(work, "data");
  const bin = path.join(work, "bin");
  for (const dir of [home, data, bin]) fs.mkdirSync(dir);
  const save = (file, value) => fs.writeFileSync(path.join(data, file + ".json"), JSON.stringify(value));
  save("setup", { email: "t@example.com", at: Date.now() });
  // Preseed No project without a folder. Otherwise startup creates a repository and checkpoints.
  save("projects", [{ id: "no-project", name: "No project" }]);
  save("api", {});
  save("cli-agents", { codex: { found: { path: path.join(bin, "stand-in"), how: "Test" }, models: [{ id: "test", label: "Test" }] } });
  // Ask picked, which the approval cards its checks answer need: a new install starts with Full access.
  save("chat-settings", { autoApprove: false });
  fs.writeFileSync(path.join(bin, "gh"), "#!/bin/sh\necho '[]'\n", { mode: 0o755 });
  return launch(t, home, data, bin, flags);
}

// A relaunch uses exactly what the previous process left on disk. `setup`, given the app as soon as it's started, runs before
// its window draws, when the chats the last quit cut off go on (main/resumeAfterQuit.ts): what it returns is `prepared`.
async function launch(t, home, data, bin, flags, setup) {
  const app = await electron.launch({
    executablePath: require("electron"), args: [path.join(__dirname, "../.."), "--hidden", "--mock-ai", ...flags],
    env: { ...process.env, HOME: home, PATH: bin, SHELL: "/bin/sh", VOID_AGENT_BIN: bin, VOID_DATA_DIR: data, VOID_MODELS_PATH: path.join(data, "api.json"), VOID_PROVIDER_ENV: "{}" },
  });
  t.after(() => app.close());
  const prepared = await setup?.(app);
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator(".new-chat").waitFor();
  assert.equal(await page.evaluate(async () => (await window.api.getState()).projects.some((p) => p.path)), false);
  return { app, page, errors, data, prepared, relaunch: (next) => launch(t, home, data, bin, flags, next) };
}

module.exports = { folderless };
