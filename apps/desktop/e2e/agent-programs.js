// The coding agents the user installs (Cursor, OpenCode and the rest: cli-agents/acp-specs.ts), found and started as their installers
// leave them, on the Mac and on Windows (.github/workflows/e2e.yml). On Windows they're .cmd files, which only cmd.exe can run, npm's
// with a shell script of the same name beside each, which nothing there can: looked for by their names alone, none was ever found.
// The app's own modules, from the build, on a stand-in agent (lib/standInAcp.js) in a folder whose name has spaces and brackets.
// Usage: node e2e/agent-programs.js   (after a build)
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node-pty");
const { TMP } = require("./lib/scratch");
const { launcher } = require("./lib/standInAcp");
delete process.env.VOID_AGENT_BIN;
// acp.ts's modules ask Electron whether the app's packaged. Out of Electron its module is only its program's path.
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false } } };
const MAIN = path.join(__dirname, "..", "dist", "main");
const { ACP_AGENTS } = require(path.join(MAIN, "cli-agents", "acp.js"));
const { candidates } = require(path.join(MAIN, "cli-agents", "acp-specs.js"));
const { shellEnv } = require(path.join(MAIN, "shellEnv.js"));
const { isProgram } = require(path.join(MAIN, "which.js"));
const windows = process.platform === "win32";

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}
const until = async (fn, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return true;
  return false;
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

(async () => {
  const work = path.join(TMP, "agent-programs");
  const dir = path.join(work, "Program Files (x86)");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const log = path.join(work, "agent.jsonl");
  const cursor = launcher(dir, "cursor-agent", "cursor", { log, url: "http://127.0.0.1:9" });
  // As npm leaves one there: its shell script, first by name.
  if (windows) fs.writeFileSync(path.join(dir, "cursor-agent"), "#!/bin/sh\nexec node\n");

  const env = await shellEnv();
  check(env.PATH?.split(path.delimiter).length > 1, "the user's environment has their PATH, by that name", Object.keys(env).filter((key) => /^path$/i.test(key)));
  const spec = { programs: ["cursor-agent"] };
  const found = candidates(spec, { ...env, PATH: [work, dir].join(path.delimiter) }).find(isProgram);
  check(found === cursor, "found on PATH, as the program that can be started", found);
  if (windows) {
    const local = path.join(work, "local");
    fs.mkdirSync(path.join(local, "cursor-agent"), { recursive: true });
    const own = launcher(path.join(local, "cursor-agent"), "cursor-agent", "cursor", { log, url: "" });
    check(candidates(spec, { LOCALAPPDATA: local, PATH: work }).find(isProgram) === own, "and where Cursor's installer puts it, though the app started before it was on PATH");
  }

  const agent = ACP_AGENTS.find(({ id }) => id === "cursor-agent");
  const looked = await agent.look({ ...env, PATH: dir }).catch((err) => err.message);
  check(looked?.found?.path === cursor && looked.models?.length === 1, "started, it answers over ACP: here, with its models", looked);
  const pids = fs.readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)).flatMap((m) => m.pid ?? []);
  check(pids.length > 0 && (await until(() => !pids.some(alive))), "and stopped, nothing of it's left running", pids.filter(alive));

  // In a terminal as Settings runs one (providerSignIn.ts): not by the app's own way of starting programs.
  let shown = "";
  const terminal = ({ file, args, env: its }) =>
    new Promise((resolve) => {
      const pty = spawn(file, args, { name: "xterm-256color", cols: 80, rows: 12, cwd: work, env: its });
      const late = setTimeout(() => pty.kill(), 20_000);
      pty.onData((data) => {
        if (!shown.includes("Press Enter") && (shown + data).includes("Press Enter")) pty.write("\r");
        shown += data;
      });
      pty.onExit(({ exitCode }) => {
        clearTimeout(late);
        resolve(exitCode);
      });
    });
  const signing = { env: { ...env, PATH: dir }, signal: new AbortController().signal, going: () => {}, open: async () => {}, terminal };
  const signedIn = await agent.signIn(signing).then(() => true, (err) => err.message);
  check(signedIn === true && shown.includes("Press Enter"), "run in a terminal to sign in, and typed in there", { signedIn, shown });
  for (const pid of pids.filter(alive)) spawnSync(windows ? "taskkill" : "kill", windows ? ["/pid", String(pid), "/T", "/F"] : ["-9", String(pid)]);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
