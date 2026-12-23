import { useId } from "react";
import type { Look } from "../../shared/labels";

/**
 * A group's tag (the user's call, Dec 23: "a solid tag symbol like a bag tag super simple, rounded design"): a tag tilted as one's
 * drawn, its point at the top left, solid, the hole by its point cut out; every corner soft, a curve from a little before it to
 * a little after, the corner its control, as our robot's head is. 11.5 across in 14, as the status symbols are.
 */
const TAG = "M1.25 3.45Q1.25 1.25 3.45 1.25H5.5Q7 1.25 8.06 2.31L11.05 5.3Q12.75 7 11.05 8.7L8.7 11.05Q7 12.75 5.3 11.05L2.31 8.06Q1.25 7 1.25 5.5Z";
const HOLE = { cx: 3.75, cy: 3.75 };
const HOLE_CUT = "M2.4 3.75a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0Z";

/** Linear's status symbols' circle, 11.5 across as the tag is: a ring's line 1.5 wide on it, or solid. */
const RING = { cx: 7, cy: 7, r: 5, fill: "none", stroke: "currentColor", strokeWidth: 1.5 } as const;
const SOLID = { cx: 7, cy: 7, r: 5.75, fill: "currentColor" } as const;
/** What's cut out of a solid one, and its line: done's check, its bend soft, its long arm bowed as a pen's is; canceled's ×. */
const CUTS = {
  done: { d: "M3.83 7.26L5.35 8.78C5.81 9.24 6.24 9.21 6.6 8.72C7.53 7.43 8.72 6.11 10.17 4.89", width: 2.3 },
  canceled: { d: "M4.95 4.95L9.05 9.05M9.05 4.95L4.95 9.05", width: 1.5 },
};

/**
 * A group's look, 14 (in a row, before its title; in a menu, before its name): its tag, or its status symbol (Linear's: backlog's
 * circle of dashes, todo's ring, in progress's ring half filled, done's and canceled's solid circle with a check or an × cut
 * out), in its color (tokens.css, --label-*), flat.
 */
export function GroupIcon({ look, size = 14 }: { look: Look; size?: number }) {
  const cut = useId();
  const props = { className: "group-icon", "data-color": look.color, viewBox: "0 0 14 14", width: size, height: size, "aria-hidden": true } as const;
  switch (look.icon) {
    case "tag":
      return (
        <svg {...props}>
          <path d={TAG + HOLE_CUT} fill="currentColor" fillRule="evenodd" />
        </svg>
      );
    case "backlog":
      // Eight dashes, the first on top.
      return (
        <svg {...props}>
          <circle {...RING} pathLength={16} strokeDasharray="1.1 0.9" strokeDashoffset={0.55} transform="rotate(-90 7 7)" />
        </svg>
      );
    case "todo":
      return (
        <svg {...props}>
          <circle {...RING} />
        </svg>
      );
    case "progress":
      return (
        <svg {...props}>
          <circle {...RING} />
          <path d="M7 4.25a2.75 2.75 0 0 1 0 5.5Z" fill="currentColor" />
        </svg>
      );
    case "done":
    case "canceled":
      return (
        <svg {...props}>
          <mask id={cut}>
            <rect width="14" height="14" fill="#fff" />
            <path d={CUTS[look.icon].d} fill="none" stroke="#000" strokeWidth={CUTS[look.icon].width} strokeLinecap="round" strokeLinejoin="round" />
          </mask>
          <circle {...SOLID} mask={`url(#${cut})`} />
        </svg>
      );
  }
}

/** No group's: the tag's outline, dashed, and its hole, in --faint: where a session's tag goes, to give it one. */
export function BlankTagIcon({ size = 14 }: { size?: number }) {
  return (
    <svg className="group-icon blank" viewBox="0 0 14 14" width={size} height={size} fill="none" stroke="currentColor" aria-hidden>
      <path d={TAG} strokeWidth={1.2} pathLength={20} strokeDasharray="1.1 0.9" />
      <circle {...HOLE} r={1.2} strokeWidth={1} />
    </svg>
  );
}
