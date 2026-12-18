import type { Priority } from "../shared/types";

export const PRIORITY_LABEL: Record<Priority, string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

/** Linear's urgent: a filled rounded square with "!" cut out. */
const URGENT = "M3 1a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V3a2 2 0 0 0-2-2H3Zm4 3h2l-.25 5h-1.5L7 4Zm2 7a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z";
/** How many of the three bars are lit. */
const LIT: Record<Priority, number> = { urgent: 3, high: 3, medium: 2, low: 1 };

/** A priority as Linear draws it: none, three dashes; low to high, one to three of three rising bars lit; urgent, the "!" square. */
export function PriorityIcon({ priority }: { priority: Priority | undefined }) {
  return (
    <svg className="priority-icon" data-priority={priority ?? "none"} width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      {priority === "urgent" ? (
        <path d={URGENT} fillRule="evenodd" />
      ) : (
        [0, 1, 2].map((i) =>
          priority ? (
            <rect key={i} x={1.5 + 5 * i} y={8 - 3 * i} width="3" height={6 + 3 * i} rx="1" opacity={i < LIT[priority] ? 1 : 0.4} />
          ) : (
            <rect key={i} x={1.5 + 5 * i} y="7.25" width="3" height="1.5" rx="0.5" />
          ),
        )
      )}
    </svg>
  );
}
