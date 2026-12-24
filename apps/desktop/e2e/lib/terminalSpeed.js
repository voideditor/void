// Loaded by speed.js. Time the first command in each folder, then another in the same shell.
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./scratch");
const { openSession } = require("./open");

function fixture() {
  const data = fs.mkdtempSync(path.join(TMP, "terminal-speed-"));
  const bin = path.join(data, "bin");
  const home = path.join(data, "home");
  const threads = path.join(data, "threads");
  for (const dir of [home, bin, threads]) fs.mkdirSync(dir);
  for (const tool of ["git", "gh"]) fs.writeFileSync(path.join(bin, tool), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const shell = fs.existsSync("/bin/zsh") ? "/bin/zsh" : "/bin/bash";
  const env = { ...process.env, HOME: home, ZDOTDIR: home, SHELL: shell, VOID_DATA_DIR: data, PATH: `${bin}:${process.env.PATH}` };
  const projects = Array.from({ length: 5 }, (_, i) => {
    const name = `Demo${i}`;
    const folder = path.join(data, name);
    fs.mkdirSync(folder);
    const id = randomUUID();
    const at = Date.now() - 60000;
    // Only the shell's output contains the joined words. Neither the command echo nor an earlier run can finish the timer.
    const text = ["first", "again"].map((word) => ["```bash", `printf 'void-%s\\n' ${word}${i}`, "```"].join("\n")).join("\n\n");
    const messages = [
      { id: randomUUID(), role: "user", text: "Show me two commands.", createdAt: at },
      { id: randomUUID(), role: "assistant", text: "", parts: [{ type: "text", text }], createdAt: at },
    ];
    const chat = { id, projectId: name, worktreePath: folder, worktreeLabel: name, title: `Run ${i}`, createdAt: at, updatedAt: at, readAt: at, messages };
    fs.writeFileSync(path.join(threads, `${id}.json`), JSON.stringify(chat));
    return { id: name, name, path: folder };
  });
  fs.writeFileSync(path.join(data, "projects.json"), JSON.stringify([...projects, { id: "no-project", name: "No project" }]));
  fs.writeFileSync(path.join(data, "api-keys.json"), JSON.stringify({ anthropic: { encrypted: Buffer.from("sk-ant-e2e-fake-1234").toString("base64"), hint: "1234" } }));
  async function time({ page, clickOn, timed, idle }, check, within) {
    const pane = [];
    const first = [];
    const again = [];
    const opened = () => !!document.querySelector(".terminal-view .xterm");
    const printed = (word) => [...document.querySelectorAll(".terminal-view .xterm-rows > div")].some((row) => row.textContent.trim() === word);
    for (const [i, project] of projects.entries()) {
      await page.locator(`.tree .row-main:has(.label:text-is("${project.name}"))`).click();
      await openSession(page, `Run ${i}`);
      const buttons = page.locator(".messages:not([hidden]) .reply").first().locator('button[aria-label="Run in terminal"]');
      await buttons.first().waitFor();
      await idle();
      const [shown, output] = await timed(await clickOn(buttons.first()), [opened, printed], `void-first${i}`);
      pane.push(shown);
      first.push(output);
      await idle();
      again.push(await timed(await clickOn(buttons.nth(1)), printed, `void-again${i}`));
    }
    check(!(await page.locator('.error-popup[data-state="open"]').count()), "no errors while running the commands");
    within("Run in terminal, a new terminal shown", pane);
    within("Run in terminal, output in a new terminal", first);
    within("Run in terminal, output in the same terminal", again);
  }
  return { env, time, close: () => fs.rmSync(data, { recursive: true, force: true }) };
}

module.exports = { fixture };
