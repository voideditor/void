import type { ModelMessage, UIMessage } from "ai";
import { setTimeout as delay } from "node:timers/promises";
import type { Effort, WorkItem, WorkLog } from "../shared/types";
import type { BackgroundWorktree } from "./backgroundWorktrees";
import { signal as kill, spawnChild } from "./children";
import { watch } from "./runaway";
import { commandLine, shellEnv } from "./shellEnv";

/** The start and end of long output, which is where errors and summaries are. */
export function clip(text: string, max = 30_000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 3);
  return `${text.slice(0, head)}\n… ${text.length - max} characters cut …\n${text.slice(text.length - (max - head))}`;
}

/**
 * What works on for a chat after the tool that started it returns, as Claude Code has it: a command, or a subagent (a background
 * agent: one its reply waits on too, so its steps can be followed). The chat shows the agent's own (AppState.work): over its
 * input box while they go, each in a tab of the side column (docs/design.md, Running; A run).
 */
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
  /** The agent's tool call that started it (its line in the chat); null for the app's own (a preview's server), no chat's work. */
  toolCallId: string | null;
  /** False for a subagent its reply waits on. */
  background: boolean;
  startedAt: number;
  endedAt: number | null;
  /** Stopped (stop_background, stop_agent, the user's Stop, its chat archived, the app quitting), not ended by itself. */
  stopped: boolean;
  /** A subagent's reply so far, as a chat's: its words and tool calls. */
  log: UIMessage | null;
  /** A subagent's conversation so far, once it's ended, for a follow-up to go on from (message_background_agent). */
  memory: Memory | null;
  /** How a subagent was started, for a follow-up to go on the same way. */
  setup: SubagentSetup | null;
}

/**
 * How a background agent was started (start_background_agent's): its model and effort (null, its chat's), whether it only
 * reads, and where it works: here, in its chat's worktree, or in a new one of its own (`made`, once it's made).
 */
export type SubagentSetup = { model: string | null; effort: Effort | null; readOnly: boolean; worktree: "here" | "new"; made: BackgroundWorktree | null };

/**
 * What a background agent did, for a follow-up to go on from (agent/index.ts): its messages, as its model's own loop had them;
 * or, a coding agent's (whose conversation isn't kept), what it was asked, did and said, as text.
 */
export type Memory = { messages: ModelMessage[] } | { transcript: string };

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
let waited = 0;
let changed = () => {};

/** Told when a task starts or ends: the app's state has them (AppState.work, subagents). */
export function onTasksChange(listener: () => void): void {
  changed = listener;
}

/** Its id: one in the background's bg-1, bg-2…, as its agent's told of it; a subagent its reply waits on, waited-1…. */
function add(task: Task): string {
  const id = task.background ? `bg-${++count}` : `waited-${++waited}`;
  tasks.set(id, task);
  return id;
}

/** A command in the background that ended on its own, not stopped: its task, its command, its exit code or the signal that ended it, and what it printed. */
export type CommandEnded = { id: string; command: string; exitCode: number; signal: string | null; output: string };

/** Stops a subagent, if it's at it, saying it was stopped (a command's `stop` says so itself: spawn). */
const stopping = (task: Task, stop: () => void) => () => {
  if (task.exitCode === null) task.stopped = true;
  stop();
};

/**
 * A command that keeps running after the tool returns (a dev server, a long test run), run with `env`: the same object, its
 * output updating; `toolCallId`, the agent's call that ran it (none: the app's own, a preview's server, no chat's work);
 * `ended` hears how it ended, unless it was stopped (stop_background, the user's Stop, its chat archived, the app quitting, a
 * preview's server replaced).
 */
export async function startTask(command: string, cwd: string, threadId: string, { env = {}, toolCallId = null, ended }: { env?: Record<string, string>; toolCallId?: string | null; ended?: (ended: CommandEnded) => void } = {}): Promise<string> {
  const proc = await spawn(command, cwd, env);
  const task: Task = Object.assign(proc, { threadId, kind: "command" as const, title: command, toolCallId, background: true, startedAt: Date.now(), endedAt: null, log: null, memory: null, setup: null });
  const id = add(task);
  void proc.done.then(() => {
    task.endedAt = Date.now();
    changed();
    if (!proc.stopped) ended?.({ id, command, exitCode: proc.exitCode ?? 1, signal: proc.signal, output: proc.output });
  });
  changed();
  return id;
}

/** A reply's words so far: what a subagent's said, while it works. */
const wordsOf = (log: UIMessage) => log.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");

/** A subagent in the background that ended, not stopped: its task, its description, whether it failed, and its report. */
export type SubagentEnded = { id: string; subagent: string; failed: boolean; report: string };

/**
 * How a subagent runs: `toolCallId`, the call that started it (start_background_agent, message_background_agent); in the
 * `background`, or waited for by its reply, which `stopWith` (that reply's signal) stops it with; `ended` hears how it ended,
 * unless it was stopped (stop_background, the user's Stop, its chat archived, the app quitting).
 */
type SubagentRun = { toolCallId: string; background: boolean; setup: SubagentSetup; stopWith?: AbortSignal; ended?: (ended: SubagentEnded) => void };

/** What a subagent's work is given: the signal that stops it, what hears its reply as it goes, and what keeps its conversation. */
export type SubagentRunning = { signal: AbortSignal; said: (log: UIMessage) => void; keep: (memory: Memory) => void };

/**
 * A subagent, a task (in the background, it keeps working after the tool returns): `work` gets the signal that stops it, hears
 * its reply as it goes (`said`: its words and tool calls), keeps its conversation as it ends (`keep`, however it ends), and
 * gives its report.
 */
export function startSubagentTask(title: string, threadId: string, work: (running: SubagentRunning) => Promise<string>, run: SubagentRun): string {
  const controller = new AbortController();
  const task: Task = { threadId, kind: "subagent", title, output: "", exitCode: null, done: Promise.resolve(), stop: () => {}, toolCallId: run.toolCallId, background: run.background, startedAt: Date.now(), endedAt: null, stopped: false, log: null, memory: null, setup: run.setup };
  task.stop = stopping(task, () => controller.abort());
  if (run.stopWith?.aborted) task.stop();
  run.stopWith?.addEventListener("abort", task.stop, { once: true });
  const id = add(task);
  const end = (output: string, exitCode: number) => {
    Object.assign(task, { output, exitCode, endedAt: Date.now() });
    if (!controller.signal.aborted) run.ended?.({ id, subagent: title, failed: exitCode !== 0, report: clip(output) });
  };
  const said = (log: UIMessage) => Object.assign(task, { log, output: wordsOf(log) });
  const keep = (memory: Memory) => {
    task.memory = memory;
  };
  task.done = work({ signal: controller.signal, said, keep })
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

/** A chat's agent's background agents and commands stopped (not its previews' servers, the app's own), once they've ended or a moment's passed: stop_agent's. */
export async function stopWorkOf(threadId: string): Promise<void> {
  const going = [...tasks.values()].filter((task) => task.threadId === threadId && task.toolCallId !== null && task.exitCode === null);
  for (const task of going) task.stop();
  await Promise.race([Promise.all(going.map((task) => task.done)), delay(3000)]);
}

/**
 * A background agent of the chat's that's ended, for a follow-up (message_background_agent): what it's for, its
 * conversation (none, if it ended before it was kept), and how it was started. One still working can't be given one yet.
 */
export function endedSubagent(id: string, threadId: string): { title: string; memory: Memory | null; setup: SubagentSetup | null } {
  const task = taskIn(id, threadId);
  if (task.kind !== "subagent") throw new Error(`${id} is a command, not a background agent.`);
  if (task.exitCode === null) throw new Error(`${id} is still working: its report comes to you as it ends. Message it then, or stop it first (stop_background).`);
  return { title: task.title, memory: task.memory, setup: task.setup };
}

export function stopTasksOf(threadId: string): void {
  for (const task of tasks.values()) if (task.threadId === threadId) task.stop();
}

export function stopAllTasks(): void {
  for (const task of tasks.values()) task.stop();
}

/** Subagents working in the background, by chat. */
export function runningSubagents(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks.values()) if (task.kind === "subagent" && task.background && task.exitCode === null) counts[task.threadId] = (counts[task.threadId] ?? 0) + 1;
  return counts;
}

/** A subagent its reply waits on, once it ends: its report; failed or stopped, what it said and why, as the error its call ends with. */
export async function subagentReport(id: string): Promise<string> {
  const task = tasks.get(id);
  if (!task) throw new Error(`There's no task ${id}.`);
  await task.done;
  if (task.exitCode !== 0) throw new Error(task.output);
  return task.output;
}

const itemOf = (id: string, task: Task, toolCallId: string): WorkItem => ({
  id,
  kind: task.kind === "subagent" ? "agent" : "command",
  title: task.title,
  toolCallId,
  background: task.background,
  startedAt: task.startedAt,
  endedAt: task.endedAt,
  exitCode: task.exitCode,
  stopped: task.stopped,
});

/** Each chat's background agents and background commands, the agent's (no preview's server), oldest first (AppState.work). */
export function workOf(): Record<string, WorkItem[]> {
  const work: Record<string, WorkItem[]> = {};
  for (const [id, task] of tasks) if (task.toolCallId !== null) (work[task.threadId] ??= []).push(itemOf(id, task, task.toolCallId));
  return work;
}

/** A chat's background agent's steps or background command's output so far, for its tab (docs/design.md, A run); none by that id, null. */
export function workLog(threadId: string, id: string): WorkLog | null {
  const task = tasks.get(id);
  if (task?.threadId !== threadId || task.toolCallId === null) return null;
  return { item: itemOf(id, task, task.toolCallId), output: task.output.slice(-200_000), log: task.log };
}

/** The user's Stop (over the input box, or in a run's tab), as stop_background: once it's ended, or a moment's passed. */
export async function stopWork(threadId: string, id: string): Promise<void> {
  const task = taskIn(id, threadId);
  task.stop();
  await Promise.race([task.done, delay(3000)]);
}
