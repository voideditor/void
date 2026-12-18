// node-pty's prebuilt spawn-helper loses its executable bit when it's unpacked from the
// registry, and then every terminal fails to start with "posix_spawnp failed". Put it back.
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);
const prebuilds = path.join(path.dirname(require.resolve("node-pty/package.json")), "prebuilds");
if (existsSync(prebuilds)) {
  for (const platform of readdirSync(prebuilds)) {
    const helper = path.join(prebuilds, platform, "spawn-helper");
    if (existsSync(helper)) chmodSync(helper, 0o755);
  }
}
