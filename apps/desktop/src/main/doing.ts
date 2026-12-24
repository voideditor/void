// What the main process did lately, for a freeze of it to be put to (freezes.ts): the page's calls by name, big files read and
// written by their kind and size. Never what's in them.

const lately: { at: number; what: string }[] = [];

export function doing(what: string): void {
  lately.push({ at: performance.now(), what });
  if (lately.length > 100) lately.shift();
}

/** What it's done since `at` (performance.now's), each once, the latest first. */
export const didSince = (at: number): string[] => [...new Set(lately.filter((did) => did.at >= at).map((did) => did.what).reverse())];
