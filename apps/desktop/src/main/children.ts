import { execFile, spawn, spawnSync, type ChildProcess, type ExecFileException, type ExecFileOptions, type SpawnOptions } from "node:child_process";
import { existsSync } from "node:fs";
import { setPriority } from "node:os";
import path from "node:path";
import { getSystemErrorMessage } from "node:util";
import type { Writable } from "node:stream";
import { isProgram, pathDirs } from "./which";

/**
 * Every process the app starts, so that none outlives it. A command and a terminal's shell each lead a process group of their
 * own, stopped with whatever they start; a short one (git, gh) is just itself. The app stops them all as it quits; killed
 * outright (SIGKILL, a crash), it can't, so the reaper (reaper.ts) does once its pipe from the app closes.
 * Windows has no process groups or signals: a process is stopped with its tree by taskkill, and nothing's started detached
 * (each would open a console window of its own).
 */
const windows = process.platform === "win32";
const children = new Map<number, { group: boolean; stop: NodeJS.Signals }>();
let reaper: Writable | null = null;

const tell = (line: string) => reaper?.writable && reaper.write(`${line}\n`);
const added = (pid: number, group: boolean, stop: NodeJS.Signals) => `+ ${pid} ${group ? "g" : "p"} ${stop}`;

/** Signals a process, and the group it leads (or just it, if that's gone); on Windows, stops it and its tree. */
export function signal(pid: number | undefined, group: boolean, sig: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  if (windows) {
    spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 10_000 });
    return;
  }
  try {
    process.kill(group ? -pid : pid, sig);
  } catch {
    if (group) signal(pid, false, sig);
  }
}

/** First thing, before anything else is started. */
export function startReaper(): void {
  const child = spawn(process.execPath, [path.join(__dirname, "reaper.js")], {
    stdio: ["pipe", "ignore", "ignore"],
    detached: true,
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.on("error", () => (reaper = null));
  child.stdin.on("error", () => {});
  child.unref();
  reaper = child.stdin;
  for (const [pid, { group, stop }] of children) tell(added(pid, group, stop));
}

/** A process the app's started, stopped with the app (by `stop`): the group it leads, if `group`. */
export function adopt(pid: number | undefined, group: boolean, stop: NodeJS.Signals = "SIGTERM"): void {
  if (pid === undefined) return;
  children.set(pid, { group, stop });
  tell(added(pid, group, stop));
}

export function release(pid: number | undefined): void {
  if (pid !== undefined && children.delete(pid)) tell(`- ${pid}`);
}

/** The reaper SIGKILLs any still there a moment after the app's gone. */
export function stopChildren(): void {
  for (const [pid, { group, stop }] of children) signal(pid, group, stop);
}

/**
 * How a program's started: itself; on Windows, a .cmd or .bat (Cursor's, npm's) by cmd.exe, which alone can run one, each word
 * quoted as it takes them.
 */
function startOf(file: string, args: readonly string[]): { file: string; args: readonly string[]; windowsVerbatimArguments?: true } {
  if (!windows || !/\.(?:cmd|bat)$/i.test(file)) return { file, args };
  const line = [file, ...args].map((word) => `"${word}"`).join(" ");
  return { file: process.env.ComSpec ?? "cmd.exe", args: ["/d", "/s", "/c", `"${line}"`], windowsVerbatimArguments: true };
}

/** spawn, leading a process group of its own (on Windows, the tree it starts), adopted until it exits. */
export function spawnChild(program: string, given: readonly string[], options: SpawnOptions): ChildProcess {
  const { file, args, ...how } = startOf(program, given);
  const child = spawn(file, args, { ...options, ...how, detached: !windows, windowsHide: true });
  adopt(child.pid, true);
  child.once("exit", () => release(child.pid));
  child.once("error", () => release(child.pid));
  return child;
}

/**
 * A command that failed: why, in the words of whatever ran (its message, which may be shown to the user, so never the command
 * itself: Node's own starts with it, "Command failed: git fetch --quiet …", the cause after); its exit code (or the error's, as
 * ENOENT), and what it printed. `command` is for the log.
 */
export class ExecError extends Error {
  readonly code: number | string | undefined;
  readonly stdout: string;
  readonly stderr: string;
  constructor(
    message: string,
    readonly command: string,
    { code, stdout, stderr }: { code: number | string | undefined; stdout: string; stderr: string },
  ) {
    super(message);
    this.code = code;
    this.stdout = stdout;
    this.stderr = stderr;
  }
}

/** A line said on the way, not why it failed: a hint, a warning (the copy-on-write tool's too). */
const ASIDE = /^(?:cow_worktree: )?(?:hint|warning):/;

/**
 * What a program said of its failing, without its "fatal: " prefixes, nor its hints and warnings where it said more; a Python one
 * that crashed, its last line, the error's.
 */
function saidIn(stderr: string): string {
  const lines = stderr.split("\n").filter((line) => line.trim());
  if (lines.some((line) => line.startsWith("Traceback ("))) return (lines.at(-1) ?? "").replace(/^[\w.]+(?:Error|Exception|Interrupt): (?:\[(?:Errno|WinError) \d+\] )?/, "").trim();
  const why = lines.filter((line) => !ASIDE.test(line));
  return (why.length > 0 ? why : lines.filter((line) => !line.startsWith("hint:"))).join("\n").replace(/^(?:(?:fatal|error|cow_worktree): )+/gm, "").trim();
}

const programOf = (file: string) => path.basename(file).replace(/\.exe$/i, "");

/** A command as it's named to the user: its program, and what git or gh was asked to do ("git fetch", "gh repo clone"). */
function nameOf(file: string, args: readonly string[]): string {
  const program = programOf(file);
  const words = { git: 1, gh: 2 }[program] ?? 0;
  const from = args.findIndex((arg, i) => !arg.startsWith("-") && !["-c", "-C"].includes(args[i - 1] ?? ""));
  const asked = from < 0 ? [] : args.slice(from, from + words);
  const end = asked.findIndex((arg) => !/^[a-z][a-z-]*$/.test(arg));
  return [program, ...(end < 0 ? asked : asked.slice(0, end))].join(" ");
}

/** What execFile says of a failure, as far as it's used. */
type Failed = Pick<ExecFileException, "killed" | "code" | "message" | "errno">;
/** What was run, as execFile has it. */
type Ran = Pick<ExecFileOptions, "cwd" | "timeout"> & { file: string; args: readonly string[] };

/** What became of one that failed with nothing said. */
function becameOf({ file, args, cwd }: Ran, { code, errno, message }: Failed): string {
  const name = nameOf(file, args);
  // Its folder gone, execFile says the same as with no such program.
  if (code === "ENOENT" && cwd !== undefined && !existsSync(cwd)) return `${String(cwd)} isn’t there any more.`;
  if (code === "ENOENT") return `${programOf(file)} isn’t installed, or Void can’t find it.`;
  if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return `${name} printed more than Void can read.`;
  if (code === "ABORT_ERR") return `${name} was stopped.`;
  if (typeof code === "string") return `${programOf(file)} couldn’t start: ${errno ? getSystemErrorMessage(errno) : message}.`;
  return typeof code === "number" ? `${name} failed (exit code ${code}).` : `${name} failed.`;
}

/** A limit, as it's said: in minutes past 2. */
const limitOf = (ms: number) => (ms > 120_000 && ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${ms / 1000} s`);

/** Why one run through execFile failed: what it said; else what became of it. */
export function execError(ran: Ran, err: Failed, stdout: string, stderr: string): ExecError {
  const command = [ran.file, ...ran.args].join(" ");
  // Killed by execFile: only past its timeout. Without what it printed, which isn't why.
  if (err.killed) return new ExecError(`${nameOf(ran.file, ran.args)} timed out after ${limitOf(ran.timeout ?? 0)}.`, command, { code: "ETIMEDOUT", stdout: "", stderr: "" });
  return new ExecError(saidIn(stderr) || becameOf(ran, err), command, { code: err.code ?? undefined, stdout, stderr });
}

/** A command stopped for running past its `timeout`: it gave no answer, where failing often is one ("no such ref"). */
export const timedOut = (err: unknown): boolean => err instanceof ExecError && err.code === "ETIMEDOUT";

/**
 * How long git has where the app asks it something quick, as long as a command has unless told otherwise (agent/shell.ts): far
 * more than it needs, even on a busy computer, so only one that's stuck is stopped, and what waits on it goes on.
 */
export const GIT_MS = 120_000;

/** The `timeout` of a command that takes as long as it takes. */
export const NO_LIMIT = 0;

/** How long a command that's timed out has to end: past it, it's not waited for (stuck on a dead network drive, it can't end). */
const ENDING_MS = 5_000;

/**
 * Programs named alone, by the PATH they were looked for in, and where they were found. Started by its name, a program's
 * looked for in each of PATH's folders in turn, every folder without it a failed start on the main thread (a terminal's PATH
 * has dozens, git's often far down it); looked for once, it's started where it is.
 */
const programs = new Map<string, string>();
const programKey = (file: string, PATH: string | undefined) => `${PATH ?? ""}\0${file}`;

/** The program in the first of PATH's folders that has it, as a start would find it; none past a relative folder (looked in from the start's own). */
function lookUp(file: string, PATH: string | undefined): string | null {
  for (const dir of pathDirs(PATH)) {
    if (!path.isAbsolute(dir)) return null;
    try {
      if (isProgram(path.join(dir, file))) return path.join(dir, file);
    } catch {
      // A folder that can't be looked in: the next, as a start goes on.
    }
  }
  return null;
}

/** Where a program named alone is: found once, it's started from there. Not on Windows, which looks for it without starting it. */
function programFile(file: string, PATH: string | undefined): string {
  if (windows || file.includes(path.sep)) return file;
  const key = programKey(file, PATH);
  const found = programs.get(key) ?? lookUp(file, PATH);
  if (!found) return file;
  programs.set(key, found);
  return found;
}

/**
 * What's to be started, started one a task, in turn. Starting a program holds the main thread a moment, and the window's input
 * waits on that thread, which passes it on to the page: started all at once, a burst (a project's git status asks for dozens)
 * held it long enough that pointing at things showed nothing.
 */
const starts: (() => void)[] = [];
let starting = false;
function startInTurn(start: () => void): void {
  starts.push(start);
  if (starting) return;
  starting = true;
  setImmediate(startNext);
}
function startNext(): void {
  try {
    starts.shift()?.();
  } finally {
    starting = starts.length > 0;
    if (starting) setImmediate(startNext);
  }
}

/**
 * A helper the app runs for itself (git, mostly) gives way to the window: a project's status asks git dozens of times at once,
 * and on a computer with few cores they'd take the CPU the window draws with, pointing at things showing nothing a moment.
 */
const HELPER_PRIORITY = 10;

/**
 * execFile, promised, started in turn (startInTurn), at a helper's priority, adopted until it exits. Its `timeout`, if it's
 * given one, counts from its start: past it, it's asked to end, and fails saying so (timedOut).
 */
export function exec(file: string, args: readonly string[], options: ExecFileOptions = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) =>
    startInTurn(() => {
      const PATH = options.env ? options.env.PATH : process.env.PATH;
      const { timeout = NO_LIMIT } = options;
      const fail = (err: Failed, stdout: string, stderr: string) => reject(execError({ file, args, cwd: options.cwd, timeout }, err, stdout, stderr));
      const late = () => fail({ killed: true, message: "" }, "", "");
      let stuck: NodeJS.Timeout | undefined;
      try {
        const child = execFile(programFile(file, PATH), args, { windowsHide: true, ...options, encoding: "utf8" }, (err, stdout, stderr) => {
          release(child.pid);
          clearTimeout(stuck);
          // Gone from where it was found (uninstalled, moved): looked for again next time.
          if (err?.code === "ENOENT") programs.delete(programKey(file, PATH));
          if (err) fail(err, stdout, stderr);
          else resolve({ stdout, stderr });
        });
        if (timeout > 0) stuck = setTimeout(late, timeout + ENDING_MS);
        adopt(child.pid, false);
        try {
          if (child.pid !== undefined) setPriority(child.pid, HELPER_PRIORITY);
        } catch {
          // Gone already: nothing to give way.
        }
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    }),
  );
}
