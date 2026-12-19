// Cross-compile once for Apple silicon. Both halves of a universal app get the same helper.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";

if (process.platform !== "darwin") process.exit(0);
const source = "native/Dictation.swift";
const output = "dist/native/void-dictation";
const sdk = spawnSync("/usr/bin/xcrun", ["--sdk", "macosx", "--show-sdk-version"], { encoding: "utf8" });
if (!(parseInt(sdk.stdout, 10) >= 26)) {
  rmSync(output, { force: true });
  console.warn("Building without dictation. The Mac helper needs the macOS 26 SDK or later.");
  process.exit(0);
}
const built = statSync(output, { throwIfNoEntry: false });
if (built && [source, import.meta.filename].every((file) => statSync(file).mtimeMs < built.mtimeMs)) process.exit(0);
mkdirSync("dist/native", { recursive: true });
execFileSync("/usr/bin/xcrun", ["--sdk", "macosx", "swiftc", "-parse-as-library", "-O", "-target", "arm64-apple-macosx26.0", source, "-o", output], { stdio: "inherit" });
