const shortened = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A count as few characters say it, lowercase: 7, 128, 1.2k, 12k, 1.2m. */
export const compact = { format: (n: number) => shortened.format(n).toLowerCase() };

type Lines = { added: number; removed: number };

/** Worktrees' uncommitted lines (`paths`, as their statuses have them), added up: a task's, and its agents' branches'. */
export const linesOf = (statuses: Partial<Record<string, Lines>>, paths: string[]): Lines =>
  paths.reduce((all, path) => ({ added: all.added + (statuses[path]?.added ?? 0), removed: all.removed + (statuses[path]?.removed ?? 0) }), { added: 0, removed: 0 });

/**
 * A task's uncommitted lines added and removed (+N −M): its worktree's and its agents' branches', added up (Kanban), while
 * there are any; no tooltip (they say what they are).
 */
export function LineCounts({ lines }: { lines: Lines }) {
  if (lines.added + lines.removed === 0) return null;
  return (
    <span className="line-counts" role="img" aria-label={`Uncommitted changes: ${lines.added} lines added, ${lines.removed} removed`}>
      <span className="added">+{compact.format(lines.added)}</span>
      <span className="removed">−{compact.format(lines.removed)}</span>
    </span>
  );
}
