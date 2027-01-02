import clsx from "clsx";

const shortened = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A count as few characters say it, lowercase: 7, 128, 1.2k, 12k, 1.2m. */
export const compact = { format: (n: number) => shortened.format(n).toLowerCase() };

type Lines = { added: number; removed: number };

/**
 * Lines added and removed (+N −M), while there are any: a session's not committed yet, the same on its tab and its row (taskTabs.ts linesOf);
 * New tab's Changes', a worktree's since it was made; or a tool call's (ToolLines). A side with none isn't drawn (docs/design.md, Line
 * counts: +N alone, −M alone; his checklist, "if one of them is +0 or −0 the other should go towards the most natural place"): the
 * one left where the pair was, right after the words in a line or a tab, ending where the pair ended at a row's right.
 */
export function LineCounts({ lines, className }: { lines: Lines; className?: string }) {
  if (lines.added + lines.removed === 0) return null;
  return (
    <span className={clsx("line-counts", className)} role="img" aria-label={`Changes: ${lines.added} lines added, ${lines.removed} removed`}>
      {lines.added > 0 && <span className="added">+{compact.format(lines.added)}</span>}
      {lines.removed > 0 && <span className="removed">−{compact.format(lines.removed)}</span>}
    </span>
  );
}

/** Lines added and removed in a sentence's words, a side with none left out: "+5 −3", "+5", "−3"; none, "". */
export const linesSaid = ({ added, removed }: Lines): string => [added > 0 && `+${added}`, removed > 0 && `−${removed}`].filter(Boolean).join(" ");
