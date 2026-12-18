// The Codex CLI the app comes with (src/main/cli-agents/codex.ts), npm's for each chip the app's packaged for, into codex/<chip>/,
// where electron-builder.yml's extraResources take it from, as claude-code.mjs does Claude Code: so each app has its own chip's
// alone, and the universal Mac app both, merged into one file. Both chips' are installed (the root package.json's
// pnpm.supportedArchitectures). Of its package, its program alone (vendor/<its target>/bin/codex): not its code mode's host,
// ripgrep or voice, none of which the app uses (its own tools are off). Beside it, its license (Apache-2.0) and notice, which go
// wherever it does: npm's packages leave them out, so they're its repository's (build/codex, at rust-v0.173.0). Run by dist.mjs
// before electron-builder; a chip whose is missing fails there.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(app, "codex");
const codex = createRequire(createRequire(path.join(app, "package.json")).resolve("@openai/codex/package.json"));
const name = process.platform === "win32" ? "codex.exe" : "codex";

rmSync(out, { recursive: true, force: true });
for (const chip of ["x64", "arm64"]) {
  let vendor;
  try {
    vendor = path.join(path.dirname(codex.resolve(`@openai/codex-${process.platform}-${chip}/package.json`)), "vendor");
  } catch {
    continue;
  }
  const from = readdirSync(vendor).map((target) => path.join(vendor, target, "bin", name)).find((file) => existsSync(file));
  if (!from) continue;
  const to = path.join(out, chip, name);
  mkdirSync(path.dirname(to), { recursive: true });
  copyFileSync(from, to);
  chmodSync(to, statSync(from).mode);
  for (const notice of ["LICENSE", "NOTICE"]) copyFileSync(path.join(app, "build", "codex", notice), path.join(out, chip, notice));
  console.log(`codex: ${process.platform}-${chip}/${name}`);
}
