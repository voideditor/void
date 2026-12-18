/**
 * The reaper (children.ts): run with node as the app starts, in a process group of its own, and told on stdin, a line each, the
 * processes the app starts ("+ <pid> g SIGTERM": one leading a group, and the signal that stops it; "p", one alone) and those
 * that end ("- <pid>"). Once its stdin closes, as the app's gone however it went, it stops those left: with their signal, and
 * a moment later SIGKILL.
 */
import { constants } from "node:os";
import { signal } from "./children";

const live = new Map<number, { group: boolean; stop: NodeJS.Signals }>();
const isSignal = (name: string | undefined): name is NodeJS.Signals => name !== undefined && Object.hasOwn(constants.signals, name);
let pending = "";

process.stdin.setEncoding("utf8");
process.stdin.on("data", (data: string) => {
  const lines = (pending + data).split("\n");
  pending = lines.pop() ?? "";
  for (const line of lines) {
    const [op, pid, kind, stop] = line.split(" ");
    if (op === "+") live.set(Number(pid), { group: kind === "g", stop: isSignal(stop) ? stop : "SIGTERM" });
    else live.delete(Number(pid));
  }
});

let reaping = false;
function reap(): void {
  if (reaping) return;
  reaping = true;
  for (const [pid, { group, stop }] of live) signal(pid, group, stop);
  setTimeout(() => {
    for (const [pid, { group }] of live) signal(pid, group, "SIGKILL");
    process.exit(0);
  }, 1500);
}
for (const event of ["end", "close", "error"]) process.stdin.on(event, reap);
// What ends the app may reach it too (its terminal's hangup, a Ctrl-C to its group): it waits for its stdin to close.
for (const sig of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(sig, () => {});
