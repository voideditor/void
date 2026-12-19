// Where a check's scratch repos, data, screenshots and log go: a folder of its own. Run by e2e/run.js, the one it's given
// (VOID_E2E_TMP), so checks running side by side never share one. Run alone, <tmp>/void-e2e/<this checkout's folder>,
// with the user ID added to void-e2e on a shared temp volume.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHECKOUT = path.basename(path.resolve(__dirname, "..", "..", "..", ".."));

// The checks remove and recreate whole trees here. Never follow a pre-existing link or
// reuse another user's directory in a shared system temp folder.
function scratchDirectory(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const info = fs.lstatSync(dir);
  if (!info.isDirectory() || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o022)))) {
    throw new Error("Unsafe test directory: " + dir);
  }
  return fs.realpathSync(dir);
}

function scratchRoot() {
  const tmp = fs.realpathSync(os.tmpdir());
  const shared = process.getuid && (fs.statSync(tmp).mode & 0o022);
  const root = path.join(tmp, shared ? "void-e2e-" + process.getuid() : "void-e2e");
  return path.join(scratchDirectory(root), CHECKOUT);
}

// A screenshot prefix is part of a filename under shots/, even on Windows.
function shotPrefix(prefix = process.argv[2]) {
  if (prefix && (/[\\/:]/.test(prefix) || prefix === "." || prefix === "..")) {
    throw new Error("Expected a screenshot prefix without a path");
  }
  return prefix;
}

const TMP = scratchDirectory(process.env.VOID_E2E_TMP || scratchRoot());
module.exports = { TMP, CHECKOUT, shotPrefix };
