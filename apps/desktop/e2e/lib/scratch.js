// Where a check's scratch repos, data, screenshots and log go: a folder of its own. Run by e2e/run.js, the one it's given
// (VOID_E2E_TMP), so checks (and a sweep's parts) running side by side never share one; run alone, <tmp>/void-e2e/<this
// checkout's folder>, so two checkouts (worktrees) checking at once don't either.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHECKOUT = path.basename(path.resolve(__dirname, "..", "..", "..", ".."));
const TMP = process.env.VOID_E2E_TMP || path.join(fs.realpathSync(os.tmpdir()), "void-e2e", CHECKOUT);
fs.mkdirSync(TMP, { recursive: true });

module.exports = { TMP: fs.realpathSync(TMP), CHECKOUT };
