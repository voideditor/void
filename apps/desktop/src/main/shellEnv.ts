import os from "node:os";
import path from "node:path";
import { signal, spawnChild } from "./children";
import { firstOf, onPath } from "./which";

const windows = process.platform === "win32";
const env = process.env;

/** The terminal's shell: the user's login shell (zsh on the Mac, bash on Linux, if none's set); on Windows, PowerShell (7 if it's there). */
export const userShell = windows ? (onPath("pwsh", env.PATH) ?? "powershell.exe") : env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : os.userInfo().shell || "/bin/bash");

/** Git for Windows' bash, where its installer puts it (or beside the git on PATH). */
function gitBash(): string | null {
  const git = onPath("git", env.PATH);
  const x86 = env["ProgramFiles(x86)"];
  const folders = [git && path.join(path.dirname(git), ".."), env.ProgramW6432 && path.join(env.ProgramW6432, "Git"), env.ProgramFiles && path.join(env.ProgramFiles, "Git"), x86 && path.join(x86, "Git")];
  return firstOf([...folders, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs", "Git")].map((dir) => dir && path.join(dir, "bin", "bash.exe")));
}

// What runs a command line, the agent's (it writes bash) and the tasks': the user's shell, with -c; on Windows, Git for Windows'
// bash, else PowerShell.
const bash = windows ? gitBash() : userShell;
const [shell, flags, shellName]: [string, string[], string] = bash
  ? [bash, ["-c"], windows ? "bash (Git for Windows)" : path.basename(bash)]
  : ["powershell.exe", ["-NoProfile", "-NonInteractive", "-Command"], "PowerShell"];

export const commandLine = (command: string): [string, string[]] => [shell, [...flags, command]];

export const commandShellName = shellName;

/** What `file` prints, run in a session of its own (spawnChild's): no terminal of the app's for it to take. */
function sessionOutput(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawnChild(file, args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (data: string) => {
      if (out.length < 8 * 1024 * 1024) out += data;
    });
    const late = setTimeout(() => signal(child.pid, true), timeout);
    const done = (err: Error | null) => {
      clearTimeout(late);
      if (err) reject(err);
      else resolve(out);
    };
    child.once("error", done);
    child.once("close", (code) => done(code === 0 ? null : new Error(`${path.basename(file)} exited with ${code}`)));
  });
}

let cached: Promise<Record<string, string>> | null = null;

/**
 * The environment a terminal would have. Apps opened from the Dock (or a desktop's launcher) don't get the PATH and other
 * variables the shell profile sets up (Homebrew, nvm…), so the shell's asked once: as a session of its own, without the terminal
 * the app may have been started from, which an interactive shell would otherwise take (and stop the app). On Windows, apps get
 * the user's whole environment, its PATH named Path there, by which nothing would find it in a copy.
 */
export function shellEnv(): Promise<Record<string, string>> {
  cached ??= (async () => {
    const base = Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined));
    if (windows) return Object.fromEntries(Object.entries(base).map(([key, value]) => [key.toUpperCase() === "PATH" ? "PATH" : key, value]));
    const marker = "__VOID_ENV__";
    const said = await sessionOutput(userShell, ["-ilc", `printf '${marker}'; env -0`], 10_000).catch(() => "");
    const found: Record<string, string> = {};
    for (const [, key = "", value = ""] of said.slice(said.indexOf(marker) + marker.length).matchAll(/([^=\0]+)=([^\0]*)/g)) found[key] = value;
    return { ...base, ...found };
  })();
  return cached;
}
