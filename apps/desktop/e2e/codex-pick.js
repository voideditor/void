// Which codex the app runs (cli-agents/codex.ts codexAt, from the build): the newest of OpenAI's own Codex CLI among those
// here, never just the first on PATH, the one the app comes with (bundledCodex: from source, npm's for this machine) first of
// them, so it's the one run unless one here is newer. npm's old codex (0.1.x, put first by an old nvm Node) knows API keys alone
// ("Set the environment variable OPENAI_API_KEY") and can't sign in with ChatGPT; it, and a copy whose install is broken, are
// passed over. Stand-in codexes, in scratch folders on PATH, newer than any real one (the app's, the ChatGPT app's,
// Conductor's) can be, or older.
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
/** The Codex CLI the app comes with: the version of npm's it's pinned to. */
const PINNED = require("../package.json").dependencies["@openai/codex"];

let failures = 0;
function check(ok, what, got) {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok || got === undefined ? "" : `\n     got: ${JSON.stringify(got)}`}`);
  if (!ok) failures++;
}

const WORK = path.join(TMP, "codex-pick");
fs.rmSync(WORK, { recursive: true, force: true });
/** A codex in a folder of its own, saying `said` (and exiting `code`) whatever it's asked. */
const codex = (name, said, code = 0) => {
  const dir = path.join(WORK, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "codex"), `#!/bin/sh\necho '${said}'${code ? ` >&2\nexit ${code}` : ""}\n`, { mode: 0o755 });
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
/** Its version's three numbers, as codexAt reads them ("codex-cli 0.173.0"). */
const versionOf = (file) => /codex-cli (\d+)\.(\d+)\.(\d+)/.exec(said(file))?.slice(1).map(Number) ?? null;
const isNewer = (a, b) => {
  const at = a.findIndex((n, i) => n !== b[i]);
  return at >= 0 && a[at] > b[at];
};
const old = codex("old", "0.1.4161352");
const broken = codex("broken", "Error: spawn codex ENOENT", 1);
const older = codex("older", "codex-cli 0.100.0");
const same = codex("same", `codex-cli ${PINNED}`);
const newer = codex("newer", "codex-cli 99.1.0");
const newest = codex("newest", "codex-cli 99.12.0-alpha.5");

(async () => {
  const bundled = bundledCodex();
  check(!!bundled && said(bundled) === `codex-cli ${PINNED}`, `the Codex CLI the app comes with, from source: npm's for this machine, codex-cli ${PINNED} (package.json's)`, { bundled, said: bundled && said(bundled) });
  const picked = await codexAt({ PATH: [old, broken, newer, newest].join(":") });
  check(picked === path.join(newest, "codex"), "the newest Codex CLI (99.12.0), not the first on PATH (npm's 0.1.x), nor a broken one, nor an older one (99.1.0), nor the app's own", picked);
  // Nothing newer than the app's on PATH: npm's old codex, a broken one, an older Codex CLI, and one as new as the app's (which
  // comes first, so it's the app's).
  const onPath = [old, broken, older, same];
  const fallback = await codexAt({ PATH: onPath.join(":") });
  const own = bundled && versionOf(bundled);
  const theirs = fallback && fallback !== bundled && !onPath.includes(path.dirname(fallback)) && versionOf(fallback);
  const where = fallback === bundled ? "the app's" : `${fallback}, ${fallback && said(fallback)}`;
  check(!!fallback && (fallback === bundled || (!!own && !!theirs && isNewer(theirs, own))), `with nothing newer than the app's on PATH, the app's own, unless one here is newer (here, ${where})`, fallback);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
