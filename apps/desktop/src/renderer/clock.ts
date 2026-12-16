import { useSyncExternalStore } from "react";

/**
 * A clock for "how long ago" words left on screen (a board row's time): each tick, what reads it is drawn again, so "now"
 * becomes "1m" with nothing else changing. One timer for all of them, running only while something reads it.
 */
const EVERY = 20_000;
const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | null = null;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    now = Date.now();
    timer = setInterval(() => {
      now = Date.now();
      for (const tick of listeners) tick();
    }, EVERY);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || timer === null) return;
    clearInterval(timer);
    timer = null;
  };
}

/** The time as of the clock's last tick: what reads it is drawn again at each. */
export const useNow = (): number => useSyncExternalStore(subscribe, () => now);
