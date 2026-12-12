import { SerializeAddon } from "@xterm/addon-serialize";
import { Terminal as Screen } from "@xterm/headless";
import { existsSync } from "node:fs";
import { spawn, type IPty } from "node-pty";
import { adopt, release } from "./children";
import { emit, type Handlers } from "./ipc";
import { shellEnv, userShell } from "./shellEnv";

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
}

/** One shell per worktree, started on first use and kept running while the app is open. */
const sessions = new Map<string, Promise<Session>>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Once there's output after chunk `after` and it's paused for `quiet` ms; `max` ms at most. */
async function settled(s: Session, after: number, quiet: number, max: number): Promise<void> {
  for (const start = Date.now(); Date.now() - start < max && (s.seq === after || Date.now() - s.lastOutput < quiet); ) await sleep(100);
}

/** node-pty's callbacks come from a thread of its own, where an exception isn't caught but aborts the app: logged instead. */
const guarded =
  <A extends unknown[]>(callback: (...args: A) => void) =>
  (...args: A) => {
    try {
      callback(...args);
    } catch (err) {
      console.error(err);
    }
  };

async function start(cwd: string): Promise<Session> {
  // A login shell, as a terminal app starts (PowerShell has no such thing).
  const env = { ...(await shellEnv()), TERM_PROGRAM: "EfficientWorktrees" };
  const pty = spawn(userShell, process.platform === "win32" ? [] : ["-l"], { name: "xterm-256color", cols: 100, rows: 30, cwd, env });
  const screen = new Screen({ cols: 100, rows: 30, scrollback: 5000, allowProposedApi: true });
  const serializer = new SerializeAddon();
  screen.loadAddon(serializer);
  const s: Session = { pty, screen, serializer, lastOutput: Date.now(), seq: 0, ready: Promise.resolve() };
  s.ready = settled(s, 0, 500, 8000);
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
  terminalRun: async (cwd, command) => {
    if (!command.trim()) throw new Error("No command.");
    await type(folder(cwd), command);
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
