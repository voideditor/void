import { accessSync, constants, existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const windows = process.platform === "win32";

/** The folders of a PATH variable's value. */
export const pathDirs = (PATH: string | undefined) => (PATH ?? "").split(path.delimiter).filter(Boolean);

/** Whether there's a file there the user can run (on Windows, any file: it has no such bit). */
function runnable(file: string): boolean {
  try {
    accessSync(file, windows ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Whether `file` is a program: a file (not a folder) the user can run. Throws where it can't be looked at (a folder the app can't enter). */
export const isProgram = (file: string | null): file is string => !!file && statSync(file, { throwIfNoEntry: false })?.isFile() === true && runnable(file);

/**
 * The files a program can be, by its name: on Windows with the extension of one that can be started (cursor-agent.cmd; npm's
 * opencode.cmd, which has a shell script named opencode beside it, for Git's bash, that Windows can't start).
 */
export const programFiles = (program: string): string[] => (windows ? [".exe", ".cmd", ".bat"].map((ext) => program + ext) : [program]);

/** The first `program` in the folders of `PATH`, or null; on Windows, with each of PATHEXT's extensions (gh.exe, az.cmd) first. */
export function onPath(program: string, PATH: string | undefined): string | null {
  const exts = windows ? (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [];
  const names = [...exts.map((ext) => program + ext.toLowerCase()), program];
  return firstOf(pathDirs(PATH).flatMap((dir) => names.map((name) => path.join(dir, name))));
}

/** The first of `files` that's there to run, or null. */
export function firstOf(files: (string | null | undefined)[]): string | null {
  return files.find((file): file is string => !!file && runnable(file)) ?? null;
}

/** Conductor's copies of an agent's program (agent-binaries/<agent>/<version>/<file>), newest version first. */
export function conductorCopies(agent: string, file: string): string[] {
  const dir = path.join(homedir(), "Library/Application Support/com.conductor.app/agent-binaries", agent);
  const versions = existsSync(dir) ? readdirSync(dir) : [];
  return versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true })).map((version) => path.join(dir, version, file));
}
