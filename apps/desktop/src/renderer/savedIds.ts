/** IDs kept on this computer as they're left, under a `key` each: which projects are open, which sessions and board sections are folded. `before`: the key they were kept under, read while there's none under `key`. */
export function savedIds(key: string, before?: string): ReadonlySet<string> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(key) ?? (before && localStorage.getItem(before)) ?? "[]");
    return new Set(Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveIds(key: string, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify([...ids]));
  } catch {
    // Not kept: as they are at first, next time.
  }
}
