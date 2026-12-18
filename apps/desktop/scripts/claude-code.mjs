// The Claude Code the Agent SDK comes with (src/main/cli-agents/claude-code.ts), for each chip the app's packaged for, into
// claude-code/<chip>/, where electron-builder.yml's extraResources take it from: so each app has its own chip's alone, and the
// universal Mac app both, merged into one file (an app with every chip's would be hundreds of MB bigger, and the universal
// app couldn't be made from two apps alike in it). Both chips' are installed (the root package.json's
// pnpm.supportedArchitectures). Run by dist.mjs before electron-builder; a chip whose is missing fails there.
import { chmodSync, copyFileSync, existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(app, "claude-code");
const sdk = createRequire(createRequire(path.join(app, "package.json")).resolve("@anthropic-ai/claude-agent-sdk"));

rmSync(out, { recursive: true, force: true });
for (const chip of ["x64", "arm64"]) {
  let dir;
  try {
    dir = path.dirname(sdk.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${chip}/package.json`));
  } catch {
    continue;
  }
  for (const name of ["claude", "claude.exe"]) {
    const from = path.join(dir, name);
    if (!existsSync(from)) continue;
    const to = path.join(out, chip, name);
    mkdirSync(path.dirname(to), { recursive: true });
    copyFileSync(from, to);
    chmodSync(to, statSync(from).mode);
    console.log(`claude-code: ${process.platform}-${chip}/${name}`);
  }
}
