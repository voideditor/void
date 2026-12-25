import { shell } from "electron";
import os from "node:os";
import { spawn, type IPty } from "node-pty";
import { baseProvider } from "../shared/providers";
import type { AiSettings, SignInWay } from "../shared/types";
import { providerOf, track } from "./analytics";
import { stopped, type SignIn } from "./cli-agents/types";
import { adopt, release } from "./children";
import { emit, type Handlers } from "./ipc";
import type { Providers } from "./providers";
import { guarded } from "./terminal";

/**
 * Settings › Providers' Sign in for a coding agent: its own sign-in, run here (cli-agents' `signIn`), one at a time for each
 * agent (whichever its account), another begun or Cancel stopping the one going; its page opened in the browser, or it run in a
 * terminal Settings shows.
 */
export function providerSignIn(providers: Providers, settings: () => Promise<AiSettings>) {
  const going = new Map<string, AbortController>();
  return {
    signInProvider: async (id, another) => {
      const agent = baseProvider(id);
      going.get(agent)?.abort();
      const controller = new AbortController();
      going.set(agent, controller);
      const { signal } = controller;
      const signIn = {
        signal,
        going: (way: SignInWay) => emit("provider:sign-in", id, way),
        open: (url: string) => shell.openExternal(url),
        terminal: (run: Parameters<SignIn["terminal"]>[0]) => runSignInTerminal(run, signal),
      };
      try {
        await providers.signInAgent(id, signIn, another);
      } finally {
        if (going.get(agent) === controller) going.delete(agent);
      }
      track("provider_connected", { provider: providerOf(id), method: "cli" });
      return settings();
    },
    cancelProviderSignIn: async (id) => going.get(baseProvider(id))?.abort(),
    providerSignInInput: async (data) => toShown((pty) => pty.write(data)),
    providerSignInResize: async (cols, rows) => toShown((pty) => pty.resize(cols, rows)),
  } satisfies Partial<Handlers>;
}

/** How often an agent run to sign in is looked at, while it runs, to see if it's signed in (`done`). */
const LOOK_MS = 4000;
/** Its size till Settings' terminal says its own (its rows: docs/design.md, Settings). */
const COLS = 80;
const ROWS = 12;

/** The sign-in shown in Settings' terminal: one at a time. */
let shown: IPty | null = null;

/**
 * An agent's sign-in run in a terminal of its own (node-pty: the program itself, no shell), Settings showing it and typing in
 * it ("provider:sign-in-data", providerSignInInput): its exit code, or 0 once `done` says it's signed in (it's ended then).
 * Stopped, it's ended.
 */
function runSignInTerminal({ file, args, env, done }: Parameters<SignIn["terminal"]>[0], signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(stopped());
    const pty = spawn(file, args, { name: "xterm-256color", cols: COLS, rows: ROWS, cwd: os.homedir(), env });
    shown = pty;
    adopt(pty.pid, true, "SIGHUP");
    let signedIn = false;
    let looking = false;
    let ended = false;
    const look = setInterval(() => {
      if (looking) return;
      looking = true;
      void done()
        .then((yes) => {
          if (yes && !signedIn && !ended) {
            signedIn = true;
            pty.kill();
          }
        })
        .finally(() => (looking = false));
    }, LOOK_MS);
    const stop = () => pty.kill();
    signal.addEventListener("abort", stop, { once: true });
    pty.onData(guarded((data: string) => emit("provider:sign-in-data", data)));
    pty.onExit(
      guarded(({ exitCode }: { exitCode: number }) => {
        ended = true;
        clearInterval(look);
        signal.removeEventListener("abort", stop);
        release(pty.pid);
        if (shown === pty) shown = null;
        if (signal.aborted) reject(stopped());
        else resolve(signedIn ? 0 : exitCode);
      }),
    );
  });
}

/** Done to the terminal shown; nothing once it's ended (typing or resizing a moment after). */
function toShown(act: (pty: IPty) => void): void {
  try {
    if (shown) act(shown);
  } catch {
    // ended meanwhile
  }
}
