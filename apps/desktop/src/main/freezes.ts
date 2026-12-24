import { app, BrowserWindow } from "electron";
import { appendFile, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PageFreeze } from "../shared/freezes";
import { store } from "./data";
import { didSince } from "./doing";
import type { Handlers } from "./ipc";

// The app's own freezes (docs/design.md, Nothing freezes), noted as they happen in freezes.jsonl, in its data folder: when,
// where (its page, or the main process, which every click goes through), for how long, and what ran. Kept on this computer.

/** Held this long, the app's felt to freeze, in ms. */
const FELT = 200;
/** How often the main process's loop is looked at. */
const EVERY = 250;
/** Late by more, the computer was asleep, unless the process was busy. */
const ASLEEP = 60_000;
/** The file's most, in bytes: past it, its older half goes. */
const MOST = 500_000;

const file = () => path.join(store.dir, "freezes.jsonl");
let writing: Promise<unknown> = Promise.resolve();

function note(where: "page" | "main", freeze: PageFreeze): void {
  const line = JSON.stringify({ at: new Date().toISOString(), version: app.getVersion(), where, ...freeze, ms: Math.round(freeze.ms) });
  writing = writing.then(() => appendFile(file(), `${line}\n`)).catch((err: unknown) => console.error("Couldn't note a freeze:", err));
}

async function trim(): Promise<void> {
  const size = await stat(file()).then((s) => s.size, () => 0);
  if (size <= MOST) return;
  const lines = (await readFile(file(), "utf8")).split("\n");
  await writeFile(file(), lines.slice(lines.length >> 1).join("\n"));
}

/**
 * The main process's own, from now on: a timer that comes late was held up, by at least that long. With no window in front the
 * system can hold timers back itself (macOS's App Nap): then only if the process was busy meanwhile.
 */
export function watchFreezes(): void {
  writing = writing.then(trim).catch(() => {});
  let [due, cpu] = [performance.now() + EVERY, process.cpuUsage()];
  setInterval(() => {
    const now = performance.now();
    const late = now - due;
    const { user, system } = process.cpuUsage(cpu);
    const real = (user + system) / 1000 > late / 2 || (late < ASLEEP && BrowserWindow.getFocusedWindow() !== null);
    if (late >= FELT && real) note("main", { ms: late, by: didSince(due - EVERY).slice(0, 8) });
    [due, cpu] = [performance.now() + EVERY, process.cpuUsage()];
  }, EVERY).unref();
}

export const freezeHandlers = {
  noteFreeze: ({ ms, by, after }) => {
    if (typeof ms !== "number" || ms < FELT || !Array.isArray(by)) return;
    note("page", { ms, by: by.slice(0, 5).map((ran) => String(ran).slice(0, 200)), ...(after !== undefined && { after: String(after).slice(0, 200) }) });
  },
} satisfies Partial<Handlers>;
