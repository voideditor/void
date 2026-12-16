// Which codex the app runs (cli-agents/codex.ts codexAt, from the build): the newest of OpenAI's own Codex CLI among those
// here, never just the first on PATH. npm's old codex (0.1.x, put first by an old nvm Node) knows API keys alone ("Set the
// environment variable OPENAI_API_KEY") and can't sign in with ChatGPT; it, and a copy whose install is broken, are passed
// over. Stand-in codexes, in scratch folders on PATH, newer than any real one (the ChatGPT app's, Conductor's) can be.
// Usage: node e2e/codex-pick.js   (after a build)
const fs = require("node:fs");
const path = require("node:path");
const { TMP } = require("./lib/scratch");
delete process.env.VOID_AGENT_BIN;
const { codexAt } = require(path.join(__dirname, "..", "dist", "main", "cli-agents", "codex.js"));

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
const old = codex("old", "0.1.4161352");
const broken = codex("broken", "Error: spawn codex ENOENT", 1);
const newer = codex("newer", "codex-cli 99.1.0");
const newest = codex("newest", "codex-cli 99.12.0-alpha.5");

(async () => {
  const picked = await codexAt({ PATH: [old, broken, newer, newest].join(":") });
  check(picked === path.join(newest, "codex"), "the newest Codex CLI (99.12.0), not the first on PATH (npm's 0.1.x), nor a broken one, nor an older one (99.1.0)", picked);
  const alone = await codexAt({ PATH: [old, broken].join(":") });
  check(alone !== path.join(old, "codex") && alone !== path.join(broken, "codex"), "with only npm's old codex and a broken one on PATH, neither: another here (the ChatGPT app's, Conductor's), or none", alone);
  console.log(failures ? `\n${failures} failed` : "\nall passed");
  process.exit(failures ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
