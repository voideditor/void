import { setTimeout as delay } from "node:timers/promises";
import { signal as kill, spawnChild } from "./children";
import { commandLine, shellEnv } from "./shellEnv";

/** The start and end of long output, which is where errors and summaries are. */
export function clip(text: string, max = 30_000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)}\n… ${text.length - max} characters cut …\n${text.slice(text.length - (max - head))}`;
}

/** What works on for a chat after the tool that started it returns, as Claude Code has it: a command, or a subagent. */
interface Task {
  threadId: string;
  kind: "command" | "subagent";
  title: string;
  /** What it's printed; a subagent's report, or what it's said so far. */
  output: string;
  /** null while it works; a subagent's 0 once it's done, 1 if it failed or was stopped. */
  exitCode: number | null;
  done: Promise<void>;
  stop: () => void;
}

type Proc = Pick<Task, "output" | "exitCode" | "done" | "stop"> & {
  /** The signal that ended it, if one did. */
  signal: NodeJS.Signals | null;
  /** Ended by its `stop` (task_stop, its chat archived, the app quitting, a preview's server replaced), not on its own. */
  stopped: boolean;
};

/** `command` in the user's shell, in its own process group, so stopping it stops its children too. */
async function spawn(command: string, cwd: string, env: Record<string, string>): Promise<Proc> {
  const [file, args] = commandLine(command);
  const child = spawnChild(file, args, { cwd, env: { ...(await shellEnv()), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  const proc: Proc = {
    output: "",
    exitCode: null,
    signal: null,
    stopped: false,
    done: Promise.resolve(),
    stop: () => {
      if (proc.exitCode !== null) return;
      proc.stopped = true;
      kill(child.pid, true);
    },
  };
  const append = (data: Buffer) => {
    proc.output = (proc.output + data.toString()).slice(-500_000);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  proc.done = new Promise((resolve) => {
    child.on("error", (err) => {
      proc.output += `${err.message}\n`;
      proc.exitCode ??= 127;
      resolve();
    });
    child.on("close", (code, signal) => {
      proc.exitCode = code ?? (signal ? 128 : 1);
      proc.signal = code === null ? signal : null;
      resolve();
    });
  });
  return proc;
}

/** Runs a command to completion, or until it times out or `signal` stops it. */
// oxlint-disable-next-line eslint/max-params -- agent/shell.ts (another's, being cut too) calls it so
export async function run(command: string, cwd: string, timeoutMs: number, signal: AbortSignal, env: Record<string, string> = {}) {
  const proc = await spawn(command, cwd, env);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.stop();
  }, timeoutMs);
  signal.addEventListener("abort", proc.stop, { once: true });
  await proc.done;
  clearTimeout(timer);
  signal.removeEventListener("abort", proc.stop);
  return { exitCode: proc.exitCode, output: clip(proc.output), timedOut };
}

const tasks = new Map<string, Task>();
let count = 0;
let changed = () => {};

/** Told when a subagent starts or stops working: the app's state has them. */
export function onTasksChange(listener: () => void): void {
  changed = listener;
}

function add(task: Task): string {
  const id = `task-${++count}`;
  tasks.set(id, task);
  return id;
}

/** A command in the background that ended on its own, not stopped: its task, its command, its exit code or the signal that ended it, and what it printed. */
export type CommandEnded = { id: string; command: string; exitCode: number; signal: string | null; output: string };

/**
 * A command that keeps running after the tool returns (a dev server, a long test run), run with `env`: the same object, its
 * output updating; `ended` hears how it ended, unless it was stopped (task_stop, its chat archived, the app quitting, a
 * preview's server replaced).
 */
export async function startTask(command: string, cwd: string, threadId: string, { env = {}, ended }: { env?: Record<string, string>; ended?: (ended: CommandEnded) => void } = {}): Promise<string> {
  const proc = await spawn(command, cwd, env);
  const id = add(Object.assign(proc, { threadId, kind: "command" as const, title: command }));
  void proc.done.then(() => {
    if (!proc.stopped) ended?.({ id, command, exitCode: proc.exitCode ?? 1, signal: proc.signal, output: proc.output });
  });
  return id;
}

/** A subagent in the background that ended, not stopped: its task, its description, whether it failed, and its report. */
export type SubagentEnded = { id: string; subagent: string; failed: boolean; report: string };

/**
 * A subagent that keeps working after the tool returns: `work` gets the signal that stops it, hears what it says, and gives its
 * report; `ended` hears how it ended, unless it was stopped (task_stop, its chat archived, the app quitting).
 */
export function startSubagentTask(title: string, threadId: string, work: (signal: AbortSignal, said: (text: string) => void) => Promise<string>, ended: (ended: SubagentEnded) => void): string {
  const controller = new AbortController();
  const task: Task = { threadId, kind: "subagent", title, output: "", exitCode: null, done: Promise.resolve(), stop: () => controller.abort() };
  const id = add(task);
  const end = (output: string, exitCode: number) => {
    Object.assign(task, { output, exitCode });
    if (!controller.signal.aborted) ended({ id, subagent: title, failed: exitCode !== 0, report: clip(output) });
  };
  task.done = work(controller.signal, (text) => (task.output = text))
    .then(
      (report) => end(report, 0),
      (err: unknown) => end(`${task.output}\n[${controller.signal.aborted ? "Stopped." : `Failed: ${err instanceof Error ? err.message : String(err)}`}]`.trim(), 1),
    )
    .finally(() => changed());
  changed();
  return id;
}

function status(id: string, task: Task) {
  const running = task.exitCode === null;
  return task.kind === "command"
    ? { id, command: task.title, running, exitCode: task.exitCode, output: clip(task.output) }
    : { id, subagent: task.title, running, ...(!running && task.exitCode !== 0 && { failed: true }), report: clip(task.output) };
}

function taskIn(id: string, threadId: string): Task {
  const task = tasks.get(id);
  if (task?.threadId !== threadId) throw new Error(`There's no task ${id} in this chat.`);
  return task;
}

/** The task's output so far, having waited up to `waitMs` for it to finish. */
export async function taskOutput(id: string, threadId: string, waitMs: number) {
  const task = taskIn(id, threadId);
  if (waitMs > 0) await Promise.race([task.done, delay(waitMs)]);
  return status(id, task);
}

export function stopTask(id: string, threadId: string) {
  const task = taskIn(id, threadId);
  task.stop();
  return status(id, task);
}

/** A command's background task as the app follows it (a preview's server): whether it's running, what it's printed, its end. */
export function commandTask(id: string): { running: boolean; output: string; done: Promise<void> } | null {
  const task = tasks.get(id);
  return task?.kind === "command" ? { running: task.exitCode === null, output: task.output, done: task.done } : null;
}

/** Stops a task, whoever's it is (a preview's server, replaced). */
export const stopTaskById = (id: string): void => tasks.get(id)?.stop();

export function stopTasksOf(threadId: string): void {
  for (const task of tasks.values()) if (task.threadId === threadId) task.stop();
}

export function stopAllTasks(): void {
  for (const task of tasks.values()) task.stop();
}

/** Subagents working in the background, by chat. */
export function runningSubagents(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks.values()) if (task.kind === "subagent" && task.exitCode === null) counts[task.threadId] = (counts[task.threadId] ?? 0) + 1;
  return counts;
}
