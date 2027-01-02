import { setTimeout as delay } from "node:timers/promises";
import type { WorkItem, WorkLog } from "../shared/types";
import { signal as kill, spawnChild } from "./children";
import { redact } from "./envVars";
import { watch } from "./runaway";
import { commandLine, shellEnv } from "./shellEnv";

/** The start and end of long output, which is where errors and summaries are. */
export function clip(text: string, max = 30_000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)}\n… ${text.length - max} characters cut …\n${text.slice(text.length - (max - head))}`;
}

/**
 * A command that works on for a chat after the tool that started it returns (bash's run_in_background, a preview's server), as
 * Claude Code has it. The chat shows its agent's own (AppState.work): over its input box while they go, each in its Background tab
 * (docs/design.md, Running; A run). Background agents are chats of their own (agent/agents.ts), not these.
 */
interface Task {
  threadId: string;
  title: string;
  /** What it's printed. */
  output: string;
  /** The keys it started with, released once its final output has been masked. */
  secrets: Record<string, string> | null;
  /** null while it runs. */
  exitCode: number | null;
  done: Promise<void>;
  stop: () => void;
  /** The agent's tool call that started it (its line in the chat); null for the app's own (a preview's server), no chat's work. */
  toolCallId: string | null;
  startedAt: number;
  endedAt: number | null;
  /** Stopped (stop_background, the user's Stop, its chat archived, its background agent's turn over, the app quitting), not ended by itself. */
  stopped: boolean;
  /** Something the app waits on itself (startWait), no command. */
  wait?: true;
}

type Proc = Pick<Task, "output" | "exitCode" | "done" | "stop"> & {
  /** The signal that ended it, if one did. */
  signal: NodeJS.Signals | null;
  /** Ended by its `stop` (stop_background, its chat archived, the app quitting, a preview's server replaced), not on its own. */
  stopped: boolean;
};

/** `command` in the user's shell, in its own process group, so stopping it stops its children too. */
async function spawn(command: string, cwd: string, env: Record<string, string>): Promise<Proc> {
  const [file, args] = commandLine(command);
  const child = spawnChild(file, args, { cwd, env: { ...(await shellEnv()), ...env }, stdio: ["ignore", "pipe", "pipe"] });
  // One that runs away (hundreds of processes, or most of the memory): stopped at once, all of it, saying why (runaway.ts).
  // Watched till nothing of it's left: what it started can run on after its first process ends.
  const watching = watch(child.pid, (why) => {
    if (proc.exitCode === null) proc.output += `\n${why}\n`;
    kill(child.pid, true, "SIGKILL");
  });
  const proc: Proc = {
    output: "",
    exitCode: null,
    signal: null,
    stopped: false,
    done: Promise.resolve(),
    // All of it, what's left once its first process has ended too (a dev server outliving the npm that started it): asked to
    // end, then made to, a few seconds on, if any of it's still there.
    stop: () => {
      if (!watching.alive()) return;
      if (proc.exitCode === null) proc.stopped = true;
      kill(child.pid, true);
      setTimeout(() => watching.alive() && kill(child.pid, true, "SIGKILL"), 5_000).unref();
    },
  };
  const append = (data: Buffer) => {
    proc.output = (proc.output + data.toString()).slice(-500_000);
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
  proc.done = new Promise((resolve) => {
    child.on("error", (err) => {
      watching.ended();
      proc.output += `${err.message}\n`;
      proc.exitCode ??= 127;
      resolve();
    });
    child.on("close", (code, signal) => {
      watching.ended();
      proc.exitCode = code ?? (signal ? 128 : 1);
      proc.signal = code === null ? signal : null;
      resolve();
    });
  });
  return proc;
}

/** How long a command that's been stopped is waited for: all of it's killed by then (Proc's `stop`), 5 s on. */
const STOPPED_MS = 6_000;

/**
 * Runs a command to completion, or until it times out or `signal` stops it. Stopped, it's over soon after, whatever it left
 * running apart from it (a daemon, in a group of its own) with its output still open.
 */
// oxlint-disable-next-line eslint/max-params -- agent/shell.ts (another's, being cut too) calls it so
export async function run(command: string, cwd: string, timeoutMs: number, signal: AbortSignal, env: Record<string, string> = {}) {
  const proc = await spawn(command, cwd, env);
  let timedOut = false;
  let waiting: NodeJS.Timeout | undefined;
  let giveUp = () => {};
  const givenUp = new Promise<void>((resolve) => {
    giveUp = resolve;
  });
  const stop = () => {
    proc.stop();
    waiting ??= setTimeout(giveUp, STOPPED_MS);
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, timeoutMs);
  signal.addEventListener("abort", stop, { once: true });
  // Stopped as it was being started: it's stopped now.
  if (signal.aborted) stop();
  await Promise.race([proc.done, givenUp]);
  clearTimeout(timer);
  clearTimeout(waiting);
  signal.removeEventListener("abort", stop);
  return { exitCode: proc.exitCode, output: clip(redact({ output: proc.output }, env).output), timedOut };
}

const tasks = new Map<string, Task>();
let count = 0;
let changed = () => {};

/** Told when a command starts or ends: the app's state has them (AppState.work). */
export function onTasksChange(listener: () => void): void {
  changed = listener;
}

/** A command in the background that ended on its own, not stopped: its id, its command, its exit code or the signal that ended it, and what it printed. */
export type CommandEnded = { id: string; command: string; exitCode: number; signal: string | null; output: string };

/** Mask before clipping, using the original values even if a key has since been replaced or removed. */
const visibleOutput = (task: Task) => task.secrets ? redact({ output: task.output }, task.secrets).output : task.output;

/**
 * A command that keeps running after the tool returns (a dev server, a long test run), run with `env`: the same object, its
 * output updating; its id bg-1, bg-2…, as its agent's told of it; `toolCallId`, the agent's call that ran it (none: the app's
 * own, a preview's server, no chat's work); `ended` hears how it ended, unless it was stopped (stop_background, the user's
 * Stop, its chat archived, its background agent's turn over, the app quitting, a preview's server replaced).
 */
export async function startTask(command: string, cwd: string, threadId: string, { env = {}, toolCallId = null, ended }: { env?: Record<string, string>; toolCallId?: string | null; ended?: (ended: CommandEnded) => void } = {}): Promise<string> {
  const secrets = { ...env };
  const proc = await spawn(command, cwd, secrets);
  // A preview's PORT is assigned by the app. Keep it visible in server diagnostics.
  if (toolCallId === null) delete secrets.PORT;
  const title = redact({ command }, secrets).command;
  const task: Task = Object.assign(proc, { threadId, title, toolCallId, secrets, startedAt: Date.now(), endedAt: null });
  const id = `bg-${++count}`;
  tasks.set(id, task);
  void proc.done.then(() => {
    task.output = visibleOutput(task);
    task.secrets = null;
    task.endedAt = Date.now();
    changed();
    if (!proc.stopped) ended?.({ id, command: task.title, exitCode: proc.exitCode ?? 1, signal: proc.signal, output: task.output });
  });
  changed();
  return id;
}

/**
 * Something the app waits on for a chat itself, with no process of its own (CI: agent/checks.ts), which the chat has as it has a
 * command run in the background: listed, read and waited for (check_background), and stopped (`stopped` is told). It's given what
 * it's to say so far, then its end. The app quitting leaves it: there's nothing to stop, and it's waited on again next time.
 */
export function startWait(title: string, { threadId, toolCallId, stopped }: { threadId: string; toolCallId: string; stopped: () => void }) {
  const id = `bg-${++count}`;
  let over = () => {};
  const done = new Promise<void>((resolve) => (over = resolve));
  const end = (exitCode: number) => {
    if (task.exitCode !== null) return;
    Object.assign(task, { exitCode, endedAt: Date.now() });
    over();
    changed();
  };
  const stop = () => {
    if (task.exitCode !== null) return;
    task.stopped = true;
    end(1);
    stopped();
  };
  const task: Task = { threadId, title, toolCallId, output: "", secrets: null, exitCode: null, done, stop, startedAt: Date.now(), endedAt: null, stopped: false, wait: true };
  tasks.set(id, task);
  changed();
  return { id, say: (output: string) => void (task.output = output), end };
}

const status = (id: string, task: Task) => ({ id, command: task.title, running: task.exitCode === null, exitCode: task.exitCode, output: clip(visibleOutput(task)) });

function taskIn(id: string, threadId: string): Task {
  const task = tasks.get(id);
  if (task?.threadId !== threadId) throw new Error(`There's no background command ${id} of this chat's (a background agent's its own: list_agents, interrupt_agent).`);
  return task;
}

/** The command's output so far, having waited up to `waitMs` for it to finish (the wait, not the command, given up as `signal` aborts). */
export async function taskOutput(id: string, threadId: string, waitMs: number, signal?: AbortSignal) {
  const task = taskIn(id, threadId);
  if (waitMs > 0) await Promise.race([task.done, delay(waitMs, undefined, { signal })]);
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
  return task ? { running: task.exitCode === null, output: visibleOutput(task), done: task.done } : null;
}

/** Stops a task, whoever's it is (a preview's server, replaced). */
export const stopTaskById = (id: string): void => tasks.get(id)?.stop();

/** A chat's agent's commands in the background stopped (not its previews' servers, the app's own): a background agent's, its turn over. */
export function stopCommandsOf(threadId: string): void {
  for (const task of tasks.values()) if (task.threadId === threadId && task.toolCallId !== null) task.stop();
}

export function stopTasksOf(threadId: string): void {
  for (const task of tasks.values()) if (task.threadId === threadId) task.stop();
}

/** The app's quitting: its commands stopped. What it waits on itself is left (startWait), but for `waits` (signed out: stopSessions.ts). */
export function stopAllTasks(waits = false): void {
  for (const task of tasks.values()) if (waits || !task.wait) task.stop();
}

const itemOf = (id: string, task: Task, toolCallId: string): WorkItem => ({
  id,
  kind: "command",
  title: task.title,
  toolCallId,
  background: true,
  startedAt: task.startedAt,
  endedAt: task.endedAt,
  exitCode: task.exitCode,
  stopped: task.stopped,
});

/** Each chat's background commands, the agent's (no preview's server), oldest first (AppState.work: its background agents too, agent/agents.ts). */
export function workOf(): Record<string, WorkItem[]> {
  const work: Record<string, WorkItem[]> = {};
  for (const [id, task] of tasks) if (task.toolCallId !== null) (work[task.threadId] ??= []).push(itemOf(id, task, task.toolCallId));
  return work;
}

/** A chat's background command's output so far, for its page (docs/design.md, A run); none by that id, null. */
export function workLog(threadId: string, id: string): WorkLog | null {
  const task = tasks.get(id);
  if (task?.threadId !== threadId || task.toolCallId === null) return null;
  return { item: itemOf(id, task, task.toolCallId), output: visibleOutput(task).slice(-200_000), log: null };
}

/** The user's Stop of a command (over the input box, or on its card), as stop_background: once it's ended, or a moment's passed. */
export async function stopWork(threadId: string, id: string): Promise<void> {
  const task = taskIn(id, threadId);
  task.stop();
  await Promise.race([task.done, delay(3000)]);
}
