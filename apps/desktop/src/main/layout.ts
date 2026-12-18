/** `items` in the saved order, those it doesn't know yet (just made) on top, or at the end; save `order` so they stay there. */
export function arrange<T>(items: T[], key: (item: T) => string, saved: string[] = [], newAtEnd = false) {
  const byKey = new Map(items.map((item) => [key(item), item]));
  const known = saved.flatMap((k) => byKey.get(k) ?? []);
  const knownKeys = new Set(known.map(key));
  const fresh = items.filter((item) => !knownKeys.has(key(item)));
  const all = newAtEnd ? [...known, ...fresh] : [...fresh, ...known];
  return { items: all, order: all.map(key) };
}

/**
 * A list's order, saved, with `shown` (some of it, in a new order, and any new to it) in its places: each of `saved`'s
 * shown ones' places taken by the next of `shown`, in order, the rest of `saved` where it was, the new ones after.
 */
export function inPlaces(saved: string[], shown: string[]): string[] {
  const ours = new Set(shown);
  const next = [...shown];
  const placed = saved.flatMap((key) => (ours.has(key) ? next.splice(0, 1) : [key]));
  return [...placed, ...next];
}

/** Runs tasks one after another: each once those before it have settled. */
export function oneAtATime() {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  };
}

/** Runs read-modify-write updates of the app's files one at a time. */
export const serialized = oneAtATime();
