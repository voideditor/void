/**
 * `run`, once at a time for the same arguments. Asked for again while it's under way, it runs once more after, for everyone who
 * asked meanwhile: a burst of any size costs two runs, and an answer is never from before it was asked for.
 */
export function shareNext<Args extends unknown[], T>(run: (...args: Args) => Promise<T>) {
  const running = new Map<string, Promise<T>>();
  const waiting = new Map<string, Promise<T>>();
  return (...args: Args): Promise<T> => {
    const key = JSON.stringify(args);
    const start = () => {
      waiting.delete(key);
      const result = run(...args).finally(() => running.delete(key));
      running.set(key, result);
      return result;
    };
    const next = waiting.get(key) ?? running.get(key)?.then(start, start);
    if (!next) return start();
    waiting.set(key, next);
    return next;
  };
}
