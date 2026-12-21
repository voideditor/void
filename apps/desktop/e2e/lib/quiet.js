// An app's stderr as the checks read it, without what the computer prints there that isn't the app's: on GitHub's macOS
// runners (.github/workflows/e2e.yml), every Electron helper says it can't reach Time Machine (they have no backupd), and
// Chromium's GPU process, compositor, Skia's WebGPU (Dawn) and crash reporter complain (they have no GPU: it exits and starts again,
// overlays go missing, Dawn's device is lost mid-draw). A check that fails on any error printed would fail on those alone.
const { Transform } = require("node:stream");

const NOISE = /XPC error for connection com\.apple\.backupd\.sandbox\.xpc|GPU process exited unexpectedly|:ERROR:(gpu|components\/viz|third_party\/crashpad)\/|While (calling|finishing) \[|third_party\/dawn\//;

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
