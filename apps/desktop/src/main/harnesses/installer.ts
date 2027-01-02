import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { HARNESS_OPTIONS, harnessOption, isHarnessId, type HarnessId, type HarnessStatus } from "../../shared/harnesses";
import { firstOf, onPath } from "../which";
import { installRoot, resolveHarnessDir } from "./vendor";

const execFileAsync = promisify(execFile);

/** Clear, user-facing error thrown before cloning when a required tool (e.g. `uv`) is absent. */
export class MissingPrerequisiteError extends Error {
  constructor(
    public readonly tool: "uv",
    public readonly harnessLabel: string,
  ) {
    super(
      `${harnessLabel} requires ${tool} to set up Python 3.12. Install ${tool} (https://docs.astral.sh/uv/), then try again.`,
    );
    this.name = "MissingPrerequisiteError";
  }
}

/**
 * Locates `uv` on PATH plus standard user/Homebrew install directories that desktop builds
 * on macOS/Linux may not inherit from an interactive shell.
 */
export function findUv(envPath: string | undefined = process.env.PATH, home: string = os.homedir()): string | null {
  const fromPath = onPath("uv", envPath);
  if (fromPath) return fromPath;
  const bin = process.platform === "win32" ? "uv.exe" : "uv";
  return firstOf([
    path.join(home, ".local", "bin", bin),
    path.join(home, ".cargo", "bin", bin),
    ...(process.platform === "win32"
      ? []
      : ["/opt/homebrew/bin/uv", "/usr/local/bin/uv"]),
  ]);
}

export interface InstallerDeps {
  findUv?: () => string | null;
  cloneRepo?: (repoUrl: string, target: string) => Promise<void>;
  setupVenv?: (uvPath: string, label: string, target: string) => Promise<void>;
}

/**
 * Reports install status (and missing prerequisites like `uv`) for every harness in `HARNESS_OPTIONS`.
 */
export function listHarnessStatuses(deps?: Pick<InstallerDeps, "findUv">): HarnessStatus[] {
  const locateUv = deps?.findUv ?? findUv;
  const hasUv = locateUv() !== null;
  return HARNESS_OPTIONS.filter((h) => h.available).map((option) => {
    if (!option.packageName) return { id: option.id, installed: true, source: "builtin" };
    const found = resolveHarnessDir(option.packageName);
    const needsUv = option.installKind === "python-uv" && found.source === "missing" && !hasUv;
    return {
      id: option.id,
      installed: found.source !== "missing",
      source: found.source,
      location: found.path,
      ...(needsUv && { missingPrereq: "uv" as const }),
    };
  });
}

async function defaultCloneRepo(repoUrl: string, target: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  try {
    await execFileAsync("git", ["clone", "--depth", "1", repoUrl, target], { timeout: 120_000 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Couldn't download harness (${msg}). Make sure git is installed and you have internet access.`);
  }
}

async function defaultSetupPythonUvVenv(uvPath: string, label: string, target: string): Promise<void> {
  const pyRel = process.platform === "win32" ? path.join(".venv", "Scripts", "python.exe") : path.join(".venv", "bin", "python");
  const python = path.join(target, pyRel);
  if (existsSync(python)) return;
  try {
    await execFileAsync(uvPath, ["venv", "--python", "3.12", path.join(target, ".venv")], { cwd: target, timeout: 120_000 });
    await execFileAsync(uvPath, ["pip", "install", "--python", python, "-e", target], { cwd: target, timeout: 120_000 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${label} cloned, but Python 3.12 setup failed (${msg}). Install uv (https://docs.astral.sh/uv/) and try again.`);
  }
}

function requireUv(option: ReturnType<typeof harnessOption>, locateUv: () => string | null): string | null {
  if (option.installKind !== "python-uv") return null;
  const uvPath = locateUv();
  if (!uvPath) throw new MissingPrerequisiteError("uv", option.label);
  return uvPath;
}

/**
 * Installs an upstream harness into Void's user-data directory directly from the app.
 * Performs a pre-flight `uv` check before cloning Python-based harnesses.
 */
export async function installHarness(id: HarnessId, deps?: InstallerDeps): Promise<HarnessStatus[]> {
  const option = harnessOption(id);
  if (!option.packageName || !option.repoUrl) return listHarnessStatuses(deps);
  const uvPath = requireUv(option, deps?.findUv ?? findUv);
  const existing = resolveHarnessDir(option.packageName);
  const target = existing.source === "missing" ? path.join(installRoot(), option.packageName) : existing.path;
  if (existing.source === "missing") await (deps?.cloneRepo ?? defaultCloneRepo)(option.repoUrl, target);
  if (uvPath) await (deps?.setupVenv ?? defaultSetupPythonUvVenv)(uvPath, option.label, target);
  return listHarnessStatuses(deps);
}

/**
 * Removes a user-installed harness from Void's user-data directory (never deletes dev/bundled checkouts).
 */
export async function uninstallHarness(id: HarnessId): Promise<HarnessStatus[]> {
  const option = harnessOption(id);
  if (!option.packageName) return listHarnessStatuses();
  const existing = resolveHarnessDir(option.packageName);
  if (existing.source === "installed") {
    await rm(existing.path, { recursive: true, force: true });
  }
  return listHarnessStatuses();
}

export function harnessHandlers() {
  return {
    harnessStatuses: async () => listHarnessStatuses(),
    installHarness: async (harness: HarnessId) => {
      if (!isHarnessId(harness)) throw new Error("Unknown harness.");
      return installHarness(harness);
    },
    uninstallHarness: async (harness: HarnessId) => {
      if (!isHarnessId(harness)) throw new Error("Unknown harness.");
      return uninstallHarness(harness);
    },
  };
}
