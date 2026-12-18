// Nothing jitters or flashes on a task's page (lib/jitter.js): its chat as a conversation and as a spec, an agent's tab, and
// the panes' edges dragged.
// Usage: node e2e/jitter-chat.js [screen ...]; --parts lists them (e2e/run.js runs each apart).
const { sweep } = require("./lib/jitter");

sweep("chat", ["chat", "spec", "agent", "drags"], process.argv.slice(2)).then(
  (failed) => process.exit(failed ? 1 : 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
