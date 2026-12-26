// The Codex CLI the app comes with (src/main/cli-agents/codex.ts), npm's for each chip the app's packaged for, into codex/<chip>/,
// where electron-builder.yml's extraResources take it from, as claude-code.mjs does Claude Code: so each app has its own chip's
// alone, and the universal Mac app both, merged into one file. Both chips' are installed (the root package.json's
// pnpm.supportedArchitectures). Of its package, its program and its code mode's host, which its web search runs in and which it
// looks for beside itself (vendor/<its target>/bin): not ripgrep or voice, which the app doesn't use (its own tools are off).
// Beside them, its license (Apache-2.0) and notice, which go wherever it does: npm's packages leave them out, so they're its
// repository's (build/codex), which e2e/codex-real.js checks are still its version's. Run by dist.mjs before electron-builder; a chip whose is missing fails there, and
// one without the host here.
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(app, "codex");
const codex = createRequire(createRequire(path.join(app, "package.json")).resolve("@openai/codex/package.json"));
const [name, host] = ["codex", "codex-code-mode-host"].map((program) => (process.platform === "win32" ? `${program}.exe` : program));

rmSync(out, { recursive: true, force: true });
for (const chip of ["x64", "arm64"]) {
  let vendor;
  try {
    vendor = path.join(path.dirname(codex.resolve(`@openai/codex-${process.platform}-${chip}/package.json`)), "vendor");
  } catch {
    continue;
  }
  const bin = readdirSync(vendor).map((target) => path.join(vendor, target, "bin")).find((dir) => existsSync(path.join(dir, name)));
  if (!bin) continue;
  mkdirSync(path.join(out, chip), { recursive: true });
  for (const program of [name, host]) {
    const to = path.join(out, chip, program);
    copyFileSync(path.join(bin, program), to);
    chmodSync(to, statSync(path.join(bin, program)).mode);
    console.log(`codex: ${process.platform}-${chip}/${program}`);
  }
  for (const notice of ["LICENSE", "NOTICE"]) copyFileSync(path.join(app, "build", "codex", notice), path.join(out, chip, notice));
}
