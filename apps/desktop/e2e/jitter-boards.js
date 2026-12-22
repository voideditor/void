// Nothing jitters or flashes on the boards (lib/jitter.js): the sidebar, a project's board, All projects', a project
// without a folder's, No project's, a task's board panel, a bot's page and a run's Transcript on it, the first run's Welcome
// screen, the shortcuts, and a task's row dragged.
// Usage: node e2e/jitter-boards.js [screen ...]; --parts lists them (e2e/run.js runs each apart).
const { sweep } = require("./lib/jitter");

sweep("boards", ["sidebar", "signed-in sidebar", "board", "all projects", "a project without a folder", "no project", "a bot's page", "a bot's run", "welcome", "shortcuts", "board drags"], process.argv.slice(2)).then(
  (failed) => process.exit(failed ? 1 : 0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
