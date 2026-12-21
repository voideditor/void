// An app's stderr as the checks read it, without what the computer prints there that isn't the app's: on GitHub's macOS
// runners (.github/workflows/e2e.yml), every Electron helper says it can't reach Time Machine (they have no backupd), and
// Chromium says its GPU process exited (they have no GPU; it starts it again). A check that fails on any error printed would
// fail on those alone.
const { Transform } = require("node:stream");

const NOISE = /XPC error for connection com\.apple\.backupd\.sandbox\.xpc|GPU process exited unexpectedly/;

/** The stream's lines but the noise, each chunk as it comes (none at all, a chunk of noise alone). */
function quiet(stream) {
  const kept = new Transform({
    transform(chunk, _encoding, done) {
      const lines = String(chunk).split("\n").filter((line) => !NOISE.test(line));
      done(null, lines.some((line) => line.trim()) ? lines.join("\n") : undefined);
    },
  });
  return stream.pipe(kept);
}

module.exports = { quiet, NOISE };
