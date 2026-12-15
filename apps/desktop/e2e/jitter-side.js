// Nothing jitters or flashes in the column beside the chat (lib/jitter.js): a new tab, Changes, Files, the terminal, the
// browser, PR, CI, a side chat and Background.
// Usage: node e2e/jitter-side.js [screen ...]; --parts lists them (e2e/run.js runs each apart).
const { sweep } = require("./lib/jitter");

sweep("side", ["side:"], process.argv.slice(2)).then(
  (failed) => process.exit(failed ? 1 : 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
