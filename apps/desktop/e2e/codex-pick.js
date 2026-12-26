// Which codex the app runs (cli-agents/codex.ts codexAt, from the build): the one it comes with (bundledCodex: from source,
// npm's for this machine), as it does Claude Code, whatever's on PATH: npm's old codex (0.1.x, put first by an old nvm Node,
// which knows API keys alone and can't sign in with ChatGPT), or a newer Codex CLI. Stand-in codexes, in scratch folders on
// PATH. And that it runs here, with the program its web search runs in beside it (as the smoke test checks the packaged app's).
// Usage: node e2e/codex-pick.js   (after a build)
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
delete process.env.VOID_AGENT_BIN;
// codex.ts asks Electron whether the app's packaged. Out of Electron its module is only its program's path: here it's the
// app run from source, as the checks run it.
const electron = require.resolve("electron");
require.cache[electron] = { id: electron, filename: electron, loaded: true, exports: { app: { isPackaged: false } } };
const { bundledCodex, codexAt } = require(path.join(__dirname, "..", "dist", "main", "cli-agents", "codex.js"));
const { bundledCodexRuns } = require(path.join(__dirname, "..", "dist", "main", "cli-agents", "codex-account.js"));
/** The Codex CLI the app comes with: the version of npm's it's pinned to. */
const PINNED = require("../package.json").dependencies["@openai/codex"];

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

const WORK = path.join(TMP, "codex-pick");
fs.rmSync(WORK, { recursive: true, force: true });
/** A codex in a folder of its own, saying `said` whatever it's asked. */
const codex = (name, said) => {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "codex"), `#!/bin/sh\necho '${said}'\n`, { mode: 0o755 });
  return dir;
};
/** What a codex says it is (its --version), or nothing. */
const said = (file) => {
  try {
    return execFileSync(file, ["--version"], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};

const bundled = bundledCodex();
check(!!bundled && said(bundled) === `codex-cli ${PINNED}`, `the Codex CLI the app comes with, from source: npm's for this machine, codex-cli ${PINNED} (package.json's)`, { bundled, said: bundled && said(bundled) });
const old = codex("old", "0.1.4161352");
const newer = codex("newer", "codex-cli 99.12.0");
check(codexAt({ PATH: [old, newer].join(":") }) === bundled, "the app's own is run, not npm's old codex first on PATH, nor a newer Codex CLI there", codexAt({ PATH: [old, newer].join(":") }));
bundledCodexRuns().then(() => null, (error) => error.message).then((wrong) => {
  check(!wrong, "it runs, and so does the program its web search runs in, beside it", wrong);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
});
