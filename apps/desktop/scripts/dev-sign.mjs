// The Electron the app runs from source (node_modules' Electron.app, signed ad hoc) signed as the installed Void is: its
// identifier, com.void.desktop, with Glass Devtools' Developer ID. The Keychain then takes the two for one program, so they
// share their Keychain key (the one Electron files under Void Desktop Safe Storage: the sign-in's, provider keys' and plugin
// tokens', in the data folder both read) without macOS asking for the login password as one reads what the other made.
// Only on a Mac with that Developer ID in its keychain (none in CI, nor for anyone without it: the app runs signed ad hoc, as
// before), and only while it isn't signed so already: once for each Electron installed. Never while it's running: signing a
// program changes it under the copy that's running. Without the hardened runtime, as Electron came: nothing it does is stopped.
// Run by `pnpm start`, before the app; run it before `electron .` too.
// Usage: node scripts/dev-sign.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const ID = "com.void.desktop";
const TEAM = "ZUZ6WG9BCN";
const run = (file, args) => execFileSync(file, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** codesign -d's word on it (said on stderr): its identifier and team. */
const signed = (app) => {
  const said = spawnSync("/usr/bin/codesign", ["-dv", app], { encoding: "utf8" });
  const all = `${said.stdout}${said.stderr}`;
  return { id: /^Identifier=(.*)$/m.exec(all)?.[1], team: /^TeamIdentifier=(.*)$/m.exec(all)?.[1] };
};

if (process.platform !== "darwin" || process.env.CI) process.exit(0);
// Electron's program (…/Electron.app/Contents/MacOS/Electron): its app, three up.
const app = path.resolve(createRequire(import.meta.url)("electron"), "..", "..", "..");
const now = signed(app);
if (now.id === ID && now.team === TEAM) process.exit(0);
const identity = /^\s*\d+\)\s+([0-9A-F]{40})\s+"Developer ID Application: .*\(ZUZ6WG9BCN\)"$/m.exec(run("/usr/bin/security", ["find-identity", "-v", "-p", "codesigning"]))?.[1];
if (!identity) process.exit(0);
const running = (() => {
  try {
    return run("/usr/bin/pgrep", ["-f", path.join(app, "Contents", "MacOS", "Electron")]).trim() !== "";
  } catch {
    return false;
  }
})();
if (running) {
  console.log("dev-sign: Electron's running from this checkout; signed as Void the next time it's started.");
  process.exit(0);
}
// What's in it first (its helpers, frameworks and libraries, each its own identifier), then the app itself as Void.
run("/usr/bin/codesign", ["--force", "--deep", "--timestamp=none", "--sign", identity, app]);
run("/usr/bin/codesign", ["--force", "--timestamp=none", "--sign", identity, "--identifier", ID, app]);
const after = signed(app);
if (after.id !== ID || after.team !== TEAM) throw new Error(`dev-sign: Electron still signed as ${after.id ?? "?"} (${after.team ?? "?"})`);
console.log(`dev-sign: ${path.relative(process.cwd(), app)} signed as Void (${ID}, ${TEAM})`);
