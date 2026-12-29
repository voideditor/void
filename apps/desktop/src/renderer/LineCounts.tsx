import clsx from "clsx";

const shortened = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A count as few characters say it, lowercase: 7, 128, 1.2k, 12k, 1.2m. */
export const compact = { format: (n: number) => shortened.format(n).toLowerCase() };

type Lines = { added: number; removed: number };

/**
 * Lines added and removed (+N −M), while there are any: New tab's Changes', a worktree's since it was made; or a tool call's (ToolLines).
 * A session's are never on its row or its tab, only an icon that it has some (stateIcons.tsx ChangesIcon).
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
