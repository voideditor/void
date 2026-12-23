import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { HARNESS_OPTIONS, harnessOption, isHarnessId, type HarnessId, type HarnessStatus } from "../../shared/harnesses";
import { installRoot, resolveHarnessDir } from "./vendor";

const execFileAsync = promisify(execFile);

/**
 * Reports install status for every harness registered in `HARNESS_OPTIONS`.
 */
export function listHarnessStatuses(): HarnessStatus[] {
  return HARNESS_OPTIONS.filter((h) => h.available).map((option) => {
    if (!option.packageName) return { id: option.id, installed: true, source: "builtin" };
    const found = resolveHarnessDir(option.packageName);
    return {
      id: option.id,
      installed: found.source !== "missing",
      source: found.source,
      location: found.path,
    };
  });
}

async function cloneRepo(repoUrl: string, target: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true });
  try {
    await execFileAsync("git", ["clone", "--depth", "1", repoUrl, target], { timeout: 120_000 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Couldn't download harness (${msg}). Make sure git is installed and you have internet access.`);
  }
}

async function setupPythonUvVenv(label: string, target: string): Promise<void> {
  const pyRel = process.platform === "win32" ? path.join(".venv", "Scripts", "python.exe") : path.join(".venv", "bin", "python");
  const python = path.join(target, pyRel);
  if (existsSync(python)) return;
  try {
    await execFileAsync("uv", ["venv", "--python", "3.12", path.join(target, ".venv")], { cwd: target, timeout: 120_000 });
    await execFileAsync("uv", ["pip", "install", "--python", python, "-e", target], { cwd: target, timeout: 120_000 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${label} cloned, but Python 3.12 setup failed (${msg}). Install uv (https://docs.astral.sh/uv/) and try again.`);
  }
}

/**
 * Installs an upstream harness into Void's user-data directory directly from the app.
 */
export async function installHarness(id: HarnessId): Promise<HarnessStatus[]> {
  const option = harnessOption(id);
  if (!option.packageName || !option.repoUrl) return listHarnessStatuses();
  const existing = resolveHarnessDir(option.packageName);
  const target = existing.source === "missing" ? path.join(installRoot(), option.packageName) : existing.path;
  if (existing.source === "missing") await cloneRepo(option.repoUrl, target);
  if (option.installKind === "python-uv") await setupPythonUvVenv(option.label, target);
  return listHarnessStatuses();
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
