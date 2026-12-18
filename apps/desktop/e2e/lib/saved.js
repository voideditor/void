// The app's chats as saved in a data folder (its threads/*.json). One deleted as they're read (listed, then gone) isn't among
// them: a check polling them while the app deletes one would otherwise trip on it.
const fs = require("node:fs");
const path = require("node:path");

/** The chats saved in `data` (none before its threads folder's made). */
function savedChats(data) {
  const dir = path.join(data, "threads");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).flatMap((f) => {
    try {
      return [JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))];
    } catch (err) {
      if (err.code === "ENOENT") return [];
      throw err;
    }
  });
}

module.exports = { savedChats };
