import clsx from "clsx";

const shortened = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A count as few characters say it, lowercase: 7, 128, 1.2k, 12k, 1.2m. */
export const compact = { format: (n: number) => shortened.format(n).toLowerCase() };

type Lines = { added: number; removed: number };

/**
 * Lines added and removed (+N −M): a task's (Kanban: the Main agent's, or its agents' branches' added up, whichever's
 * more), or a branch's (its agent tab and New tab's Changes), while there are any: each worktree's since it was made.
 */
export function LineCounts({ lines, className }: { lines: Lines; className?: string }) {
  if (lines.added + lines.removed === 0) return null;
  return (
    <span className={clsx("line-counts", className)} role="img" aria-label={`Changes: ${lines.added} lines added, ${lines.removed} removed`}>
      <span className="added">+{compact.format(lines.added)}</span>
      <span className="removed">−{compact.format(lines.removed)}</span>
    </span>
  );
}
