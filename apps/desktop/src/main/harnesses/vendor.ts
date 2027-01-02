import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Writable user-data root where in-app installed harnesses live (`<userData>/harnesses/`).
 * Registered once at startup by `setHarnessInstallRoot(...)`.
 */
let userDataRoot: string | null = null;

export function setHarnessInstallRoot(dir: string): void {
  userDataRoot = path.join(dir, "harnesses");
}

export function installRoot(): string {
  return userDataRoot ?? path.join(process.cwd(), "vendor");
}

/**
 * Finds an upstream harness checkout: checks user-data installs, dev `vendor/`, and packaged `resources/vendor/`.
 */
export function resolveHarnessDir(packageName: string): { path: string; source: "bundled" | "installed" | "missing" } {
  const installed = userDataRoot ? path.join(userDataRoot, packageName) : null;
  if (installed && existsSync(installed)) return { path: installed, source: "installed" };
  const bundled = [
    path.join(__dirname, "../../../../../vendor", packageName),
    path.join(process.cwd(), "vendor", packageName),
    ...(typeof process.resourcesPath === "string" ? [path.join(process.resourcesPath, "vendor", packageName)] : []),
  ];
  const found = bundled.find((p) => existsSync(p));
  if (found) return { path: found, source: "bundled" };
  return { path: installed ?? path.join(__dirname, "../../../../../vendor", packageName), source: "missing" };
}

export function vendorPath(...segments: string[]): string {
  const [pkg, ...rest] = segments;
  if (!pkg) return installRoot();
  return path.join(resolveHarnessDir(pkg).path, ...rest);
}

export function harness2Python(): string {
  const rel = process.platform === "win32" ? path.join(".venv", "Scripts", "python.exe") : path.join(".venv", "bin", "python");
  return vendorPath("harness2", rel);
}
