import type { UsageLimit } from "../../shared/types";
import { comingAt } from "../time";

/** How near its end a limit is, as its color says: getting there (orange), then all but used (red). */
export const usageLevel = ({ used }: UsageLimit): "high" | "full" | undefined => {
  if (used >= 90) return "full";
  return used >= 75 ? "high" : undefined;
};

/** How much is used, in words; none left, it says so. */
export const usageWords = ({ used }: UsageLimit): string => (used >= 100 ? "Limit reached" : `${Math.round(used)}% used`);

/** An account's plan's limits (docs/design.md, Usage), a line each: its name, a bar as full as it's used, how much, and when it starts over. */
export function UsageLimits({ limits }: { limits: UsageLimit[] }) {
  return (
    <span className="usage">
      {limits.map((limit) => (
        <span key={limit.name} className="usage-limit" data-level={usageLevel(limit)}>
          <span>{limit.name}</span>
          <span className="usage-bar" role="meter" aria-label={`${limit.name} limit`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(limit.used)}>
            <span style={{ width: `${Math.min(100, limit.used)}%` }} />
          </span>
          <span className="usage-words">
            {usageWords(limit)}
            {limit.resetsAt !== null && ` · resets ${comingAt(limit.resetsAt)}`}
          </span>
        </span>
      ))}
    </span>
  );
}
