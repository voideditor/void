// Packages the app with electron-builder (see electron-builder.yml) for the platform this runs on: node scripts/dist.mjs.
// - The Mac: signed with a Developer ID and notarized when CSC_LINK has the certificate and APPLE_ID,
//   APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID the notarization credentials, as in CI; else signed ad hoc, with no hardened
//   runtime (it's for notarizing, and ad hoc it'd keep node-pty from loading), which opens once macOS is told it may (Privacy
//   & Security, Open Anyway).
// - Windows: signed with Azure Artifact Signing, as kube.new is, when ARTIFACT_SIGNING_ENDPOINT, ARTIFACT_SIGNING_ACCOUNT and
//   ARTIFACT_SIGNING_PROFILE name Glass Devtools' signing account and certificate profile, signed in to Azure (az login) as an
//   app that may sign with it, as in CI: every program in it and its installer, and the app then takes only updates signed by
//   Glass Devtools. Else unsigned, so SmartScreen asks once (More info, Run anyway). node-pty's own builds for both chips go
//   in as they are: rebuilding it would compile it, for the other chip too.
// - Linux: for the chip of the machine this runs on, node-pty compiled for it as it installed (it brings no Linux builds).
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
// Each chip's Claude Code and Codex, where electron-builder.yml takes the app's own from.
import "./claude-code.mjs";
import "./codex.mjs";

const platform = { darwin: "--mac", win32: "--win", linux: "--linux" }[process.platform];
if (!platform) throw new Error(`Void isn't built for ${process.platform}.`);
if (platform === "--mac" && !existsSync("dist/native/void-dictation")) throw new Error("Packaging Void for Mac requires the macOS 26 SDK or later for dictation.");

// Unset, not empty: CI passes each secret it has, empty if none, and electron-builder takes an empty CSC_LINK for a file.
const env = { ...process.env };
const secrets = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_ID", "APPLE_APP_SPECIFIC_PASSWORD", "APPLE_TEAM_ID", "ARTIFACT_SIGNING_ENDPOINT", "ARTIFACT_SIGNING_ACCOUNT", "ARTIFACT_SIGNING_PROFILE"];
for (const name of secrets) if (!env[name]) delete env[name];
const signed = !!env.CSC_LINK;
// A release runner builds one Mac variant. The architecture flag alone would still include the other targets from
// electron-builder.yml. With no selection, keep the full local build.
const macArch = platform === "--mac" && env.VOID_MAC_ARCH;
if (macArch && !["arm64", "x64", "universal"].includes(macArch)) throw new Error(`Unexpected Mac architecture: ${macArch}`);
const targets = !macArch ? [] : macArch === "universal" ? ["dmg:universal"] : [`dmg:${macArch}`, `zip:${macArch}`];
const azure = env.ARTIFACT_SIGNING_ACCOUNT && {
  // the name on Glass Devtools' certificate, which the app checks an update's signature for (electron-updater)
  publisherName: "Glass Devtools, Inc.",
  endpoint: env.ARTIFACT_SIGNING_ENDPOINT,
  codeSigningAccountName: env.ARTIFACT_SIGNING_ACCOUNT,
  certificateProfileName: env.ARTIFACT_SIGNING_PROFILE,
};
const own = {
  "--mac": signed ? ["-c.mac.notarize=true"] : ["-c.mac.identity=-", "-c.mac.hardenedRuntime=false"],
  "--win": ["-c.npmRebuild=false", ...Object.entries(azure || {}).map(([key, value]) => `-c.win.azureSignOptions.${key}=${value}`)],
  "--linux": [],
}[platform];
// electron-builder's command, run by node: pnpm's is pnpm.cmd on Windows, which only a shell runs, and a shell would split the
// publisher's name at its spaces.
const builder = createRequire(import.meta.url).resolve("electron-builder/cli.js");
execFileSync(process.execPath, [builder, platform, ...targets, "--publish", "never", ...own], {
  stdio: "inherit",
  env: { ...env, ...(!signed && { CSC_IDENTITY_AUTO_DISCOVERY: "false" }) },
});
