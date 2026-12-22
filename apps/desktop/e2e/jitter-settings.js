// Nothing jitters or flashes in Settings (lib/jitter.js): every section.
// Usage: node e2e/jitter-settings.js [section ...]; --parts lists them (e2e/run.js runs each apart).
const { sweep } = require("./lib/jitter");

sweep("settings", ["settings", "project settings"], process.argv.slice(2)).then(
  (failed) => process.exit(failed ? 1 : 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
