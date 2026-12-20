import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal as Screen, type IMarker } from "@xterm/headless";
import { existsSync } from "node:fs";
import { spawn, type IPty } from "node-pty";
import { adopt, release } from "./children";
import { emit, type Handlers } from "./ipc";
import { userShell } from "./shellEnv";
import { shellName, withMarks } from "./shellMarks";

/** A command the user ran from a chat's reply (its ▶, terminalRun), typed `at`. */
interface Played {
  chat: string;
  command: string;
  at: number;
}

/** A command run from a chat's reply that ended: the end of what it printed, as the terminal showed it, and its exit code. */
export interface CommandRan {
  chat: string;
  command: string;
  exitCode: number | null;
  output: string;
}

/** A worktree's shell, and a headless copy of what its terminal shows, to read it and to draw it again in a new view. */
interface Session {
  pty: IPty;
  screen: Screen;
  serializer: SerializeAddon;
  lastOutput: number;
  /** Counts output chunks, so a new view can tell which ones its snapshot has. */
  seq: number;
  /** Once the shell's shown its first prompt. */
  ready: Promise<void>;
  /** Its shell marks where each command starts and ends (shellMarks.ts), by our hooks or its own. */
  marked: boolean;
  /** A command typed from a reply, not marked started yet. */
  played: Played | null;
  /** The command running, as its shell marked it: where what it prints starts, and the reply's command it is, if one. */
  running: { start: IMarker | undefined; played: Played | null } | null;
}

/** A command typed from a reply that its shell hasn't marked started in this long won't be (a line left open, a shell that doesn't mark). */
const STARTS_WITHIN = 10_000;

let ran: (command: CommandRan) => void = () => {};
/** A command run from a chat's reply ended (its shell marks commands): told to `listener`, for that chat (agent/reports.ts). */
export function onCommandRan(listener: (command: CommandRan) => void): void {
  ran = listener;
}

/** One shell per worktree, started on first use and kept running while the app is open. */
const sessions = new Map<string, Promise<Session>>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Once there's output after chunk `after` and it's paused for `quiet` ms; `max` ms at most. */
async function settled(s: Session, after: number, quiet: number, max: number): Promise<void> {
  for (const start = Date.now(); Date.now() - start < max && (s.seq === after || Date.now() - s.lastOutput < quiet); ) await sleep(100);
}

/** node-pty's callbacks come from a thread of its own, where an exception isn't caught but aborts the app: logged instead. */
export const guarded =
  <A extends unknown[]>(callback: (...args: A) => void) =>
  (...args: A) => {
    try {
      callback(...args);
    } catch (err) {
      console.error(err);
    }
  };

/**
 * Wait for the first prompt (shellMarks.ts), even if a startup file prints a banner and then goes quiet.
 * An editor enabling bracketed paste also signals it's ready, e.g. when a plugin replaced our zle-line-init hook.
 * Only shells without our hooks use silence as a hint. Keep the old upper bound if the hooks never run.
 */
function firstPrompt(s: Session): Promise<void> {
  return new Promise((resolve) => {
    const timeout = setTimeout(ready, 8000);
    const editor = s.screen.parser.registerCsiHandler({ prefix: "?", final: "h" }, (modes) => {
      if (modes.includes(2004)) ready();
      return false;
    });
    function ready() {
      clearTimeout(timeout);
      editor.dispose();
      resolve();
    }
    s.screen.parser.registerOscHandler(133, (mark) => {
      marked(s, mark);
      if (mark === "A" || mark === "B") ready();
      return true;
    });
    if (!s.marked) void settled(s, 0, 500, 8000).then(ready);
  });
}

async function start(cwd: string): Promise<Session> {
  // The interactive login shell reads the user's profiles itself. Asking shellEnv() first would run them twice in series.
  const shell = await withMarks(userShell, { ...process.env, TERM_PROGRAM: "EfficientWorktrees" });
  const pty = spawn(userShell, shell.args, { name: "xterm-256color", cols: 100, rows: 30, cwd, env: shell.env });
  const screen = new Screen({ cols: 100, rows: 30, scrollback: 5000, allowProposedApi: true });
  const serializer = new SerializeAddon();
  screen.loadAddon(serializer);
  const s: Session = { pty, screen, serializer, lastOutput: Date.now(), seq: 0, ready: Promise.resolve(), marked: shell.marked, played: null, running: null };
  s.ready = firstPrompt(s);
  // A command that clears the screen (ED 2 or 3, as clear does): what it prints after starts at the screen's top, marked as it's cleared.
  screen.parser.registerCsiHandler({ final: "J" }, ([mode]) => {
    if (s.running && (mode === 2 || mode === 3) && screen.buffer.active.type === "normal") {
      s.running.start?.dispose();
      s.running.start = screen.registerMarker(-screen.buffer.active.cursorY);
    }
    return false;
  });
  pty.onData(
    guarded((data: string) => {
      s.lastOutput = Date.now();
      s.seq++;
      screen.write(data);
      emit("terminal:data", cwd, data, s.seq);
    }),
  );
  // It leads a session: its process group is stopped with the app as its terminal going would stop it, by a hangup.
  adopt(pty.pid, true, "SIGHUP");
  pty.onExit(
    guarded(() => {
      release(pty.pid);
      sessions.delete(cwd);
      screen.dispose();
      emit("terminal:exit", cwd);
    }),
  );
  return s;
}

function session(cwd: string): Promise<Session> {
  let s = sessions.get(cwd);
  if (!s) {
    s = start(cwd);
    sessions.set(cwd, s);
    s.catch(() => sessions.delete(cwd));
  }
  return s;
}

/** A command typed from a reply, waiting to be marked started, unless it's waited too long. */
const waiting = (s: Session): Played | null => (s.played && Date.now() - s.played.at < STARTS_WITHIN ? s.played : null);

/**
 * The shell's mark (OSC 133): C, a command's output starts here (one already running's goes on: a second C, a shell's own
 * marks beside ours); D;<exit code>, the command ended, and the shell's at its prompt. The command typed from a reply that a
 * C starts is that command's, and its D tells its chat (onCommandRan); a D with none running (an empty line, bash's every
 * prompt) leaves no typed one waiting.
 */
function marked(s: Session, mark: string): void {
  const [kind, code] = mark.split(";");
  s.marked = true;
  if (kind === "C" && !s.running) {
    s.running = { start: s.screen.registerMarker(0), played: waiting(s) };
    s.played = null;
  }
  if (kind !== "D") return;
  const done = s.running;
  s.running = null;
  s.played = null;
  if (done?.played) {
    const exitCode = code !== undefined && /^\d+$/.test(code) ? Number(code) : null;
    ran({ chat: done.played.chat, command: done.played.command, exitCode, output: shownSince(s.screen, done.start) });
  }
  done?.start?.dispose();
}

/** `start`'s line, up to `end`; the oldest line if it's gone (scrolled past what's kept, or a reset) or below `end`. */
const lineOf = (start: IMarker | undefined, end: number): number => (start && !start.isDisposed && start.line >= 0 && start.line <= end ? start.line : 0);

/**
 * What the terminal shows from `start` to its cursor: what a command printed, as it was left (a progress line drawn over, its
 * last), no colors, its lines as the screen wrapped them joined again. zsh's mark of output that ended mid-line ("%",
 * PROMPT_SP, which wraps the prompt onto a line of its own) isn't its.
 */
function shownSince(screen: Screen, start: IMarker | undefined): string {
  const buffer = screen.buffer.normal;
  const end = buffer.baseY + buffer.cursorY;
  const lines: string[] = [];
  for (let i = lineOf(start, end); i <= end; i++) {
    const line = buffer.getLine(i);
    if (!line) break;
    const text = line.translateToString(false, 0, i === end ? buffer.cursorX : undefined);
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  const shown = lines.map((line) => line.trimEnd());
  const last = shown.length - 1;
  if (buffer.getLine(end)?.isWrapped && buffer.cursorX === 0 && last >= 0) shown[last] = shown[last]?.replace(/[%#]$/, "") ?? "";
  return shown.join("\n").replace(/^\s*\n|\s+$/g, "");
}

/** A shell builtin like read keeps the shell in the foreground. Its command marks still tell us it's busy. */
const SHELLS = new Set(["zsh", "bash", "sh", "dash", "fish", "ksh", "mksh", "tcsh", "csh", "nu", "elvish", "pwsh", "powershell"]);
const busy = (s: Session): boolean => s.running !== null || waiting(s) !== null || (process.platform !== "win32" && !SHELLS.has(shellName(s.pty.process)));

/** Everything written to the screen so far has been parsed. */
const flushed = (s: Session) => new Promise<void>((resolve) => s.screen.write("", resolve));

export async function readTerminal(cwd: string, lines = 60): Promise<string> {
  const s = await session(cwd);
  await flushed(s);
  const buffer = s.screen.buffer.active;
  const last = buffer.baseY + buffer.cursorY;
  const out: string[] = [];
  for (let i = Math.max(0, last - lines + 1); i <= last; i++) out.push(buffer.getLine(i)?.translateToString(true) ?? "");
  return out.join("\n").trimEnd();
}

/** Types `command` and Return, as if the user had, once the shell's ready for it. */
async function type(cwd: string, command: string): Promise<Session> {
  const s = await session(cwd);
  await s.ready;
  s.pty.write(`${command}\r`);
  return s;
}

/** Runs `command` in the terminal; the screen once its output pauses for a second (10 s at most), when most commands are done. */
export async function runInTerminal(cwd: string, command: string): Promise<string> {
  const before = (await session(cwd)).seq;
  await settled(await type(cwd, command), before, 1000, 10_000);
  return readTerminal(cwd, 40);
}

/** Ends a shell as its terminal going would: a hangup (on Windows, which has no signals, it's just ended). */
const hangUp = (pty: IPty) => (process.platform === "win32" ? pty.kill() : pty.kill("SIGHUP"));

/** Ends every shell and waits for each to be gone (a second at most): node-pty's last call, its exit, coming as the app closes would abort it. */
export async function closeTerminals(): Promise<void> {
  const shells = (await Promise.all([...sessions.values()].map((s) => s.catch(() => null)))).filter((s): s is Session => s !== null);
  await Promise.all(
    shells.map(
      (s) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, 1000);
          s.pty.onExit(() => resolve());
          hangUp(s.pty);
        }),
    ),
  );
}

export function closeTerminal(cwd: string): void {
  void sessions.get(cwd)?.then((s) => hangUp(s.pty), () => {});
}

/** For the smoke test (main.ts): the user's shell starts in a terminal of its own (node-pty, native) and says something. */
export async function smokeShell(cwd: string): Promise<void> {
  const s = await session(cwd);
  await settled(s, 0, 0, 20_000);
  closeTerminal(cwd);
  if (s.seq === 0) throw new Error(`the terminal's shell (${userShell}) said nothing`);
}

function folder(cwd: string): string {
  if (!existsSync(cwd)) throw new Error("No such folder.");
  return cwd;
}

export const terminalHandlers = {
  // What the terminal shows, to draw in a new view, and the last chunk that has (later ones come as terminal:data).
  terminalOpen: async (cwd) => {
    const s = await session(folder(cwd));
    let seq: number;
    do {
      seq = s.seq;
      await flushed(s);
    } while (seq !== s.seq);
    return { screen: s.serializer.serialize(), seq };
  },
  // Never typed into a command that's running. From a chat's reply, at the shell's prompt: once it ends, its chat's told.
  terminalRun: async (cwd, command, chat) => {
    if (!command.trim()) throw new Error("No command.");
    const s = await session(folder(cwd));
    await s.ready;
    if (busy(s)) throw new Error("The terminal’s running a command.");
    s.pty.write(`${command}\r`);
    if (chat && s.marked) s.played = { chat, command, at: Date.now() };
  },
  terminalInput: async (cwd, data) => {
    if (existsSync(cwd)) (await session(cwd)).pty.write(data);
  },
  terminalResize: async (cwd, cols, rows) => {
    const s = await sessions.get(cwd);
    s?.pty.resize(cols, rows);
    s?.screen.resize(cols, rows);
  },
} satisfies Partial<Handlers>;
