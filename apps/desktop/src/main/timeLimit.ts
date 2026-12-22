/** How long a web page has to come, all of it, unless the agent gives it longer; and the longest it can, as for a command (shell.ts). */
export const PAGE_S = 60;
export const MAX_PAGE_S = 600;

/**
 * What `work` comes to, or an error saying `late` once it's taken `ms`: an agent's call that hangs ends so, as its chat waits
 * on it a day otherwise (cli-agents). `work` is told to stop, by the signal it's given (aborted then, and as `signal` is), but
 * not waited for: what hangs may never hear.
 */
export async function timeLimited<T>(ms: number, late: string, work: (signal: AbortSignal) => PromiseLike<T> | T, signal?: AbortSignal): Promise<T> {
  const limit = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(late);
      reject(error);
      limit.abort(error);
    }, ms);
  });
  try {
    return await Promise.race([work(signal ? AbortSignal.any([signal, limit.signal]) : limit.signal), tooLate]);
  } finally {
    clearTimeout(timer);
  }
}
