import type { WorktreeStatus } from "../shared/types";
import { Tip } from "./Tip";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

/** A task's worktree's uncommitted lines added and removed (+N −M), while it has any; its tooltip, Changes (clicked, its row). */
export function LineCounts({ status }: { status: WorktreeStatus | undefined }) {
  if (!status || status.added + status.removed === 0) return null;
  return (
    <Tip label="Changes">
      <span className="line-counts" role="img" aria-label={`Uncommitted changes: ${status.added} lines added, ${status.removed} removed`}>
        <span className="added">+{compact.format(status.added)}</span>
        <span className="removed">−{compact.format(status.removed)}</span>
      </span>
    </Tip>
  );
}
