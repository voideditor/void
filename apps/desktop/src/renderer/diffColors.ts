import type { HunkData, HunkTokens } from "react-diff-view";

/** A file's name, the last part of its path: what its language goes by. */
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Each file name's highlighter once its language has loaded (null for none). */
export const highlighters = new Map<string, ((hunks: HunkData[]) => HunkTokens) | null>();

export async function loadHighlighter(name: string): Promise<void> {
  const { highlighterFor } = await import("./diffHighlight");
  highlighters.set(name, await highlighterFor(name).catch(() => null));
}

/**
 * A unified diff's files' highlighters, loaded as it's read (a worktree's changes, a pull request's), so its lines show
 * colored from their first frame, never plain first.
 */
export function loadHighlighters(diff: string): Promise<unknown> {
  const names = new Set([...diff.matchAll(/^(?:\+\+\+ b|--- a)\/(.+)$/gm)].map(([, path = ""]) => nameOf(path)));
  return Promise.all([...names].filter((name) => !highlighters.has(name)).map(loadHighlighter));
}
