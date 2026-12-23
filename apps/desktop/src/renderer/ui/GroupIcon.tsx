import { tintOf, type Look } from "../../shared/labels";

/**
 * A group's tag (the user's call, Dec 23: "a solid tag symbol like a bag tag super simple, rounded design"): a tag tilted as one's
 * drawn, its point at the top left, solid, the hole by its point cut out; every corner soft, a curve from a little before it to
 * a little after, the corner its control, as our robot's head is. 11.5 across in 14, as the status symbols are.
 */
const TAG = "M1.25 3.45Q1.25 1.25 3.45 1.25H5.5Q7 1.25 8.06 2.31L11.05 5.3Q12.75 7 11.05 8.7L8.7 11.05Q7 12.75 5.3 11.05L2.31 8.06Q1.25 7 1.25 5.5Z";
const HOLE_CUT = "M2.4 3.75a1.35 1.35 0 1 0 2.7 0a1.35 1.35 0 1 0-2.7 0Z";

/**
 * The status symbols, as GitHub draws its own (the user's call, Dec 23: "everything gets a cirlce, not filled, in progress has dot
 * in center done/canceld is circle with check or x"): a ring, 11.5 across as the tag is, its line 1.5; Backlog's of eight
 * dashes; In progress's a dot in it; Done's a check, its bend soft; Canceled's an ×.
 */
const RING = { cx: 7, cy: 7, r: 5, fill: "none", stroke: "currentColor", strokeWidth: 1.5 } as const;
const MARK = { fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;
const CHECK = "M4.6 7.3L5.75 8.45C6.1 8.8 6.43 8.78 6.7 8.4C7.4 7.43 8.3 6.43 9.4 5.5";
const CROSS = "M5.25 5.25L8.75 8.75M8.75 5.25L5.25 8.75";

/**
 * A group's look, 14 (in a row, before its title; in its picker): its tag, in its color, flat; or its status symbol (the user's
 * call, Dec 23: "the linear icons should be uncolored ... done and canceled should be green / red").
 */
export function GroupIcon({ look, size = 14 }: { look: Look; size?: number }) {
  const props = { className: "group-icon", "data-color": tintOf(look), viewBox: "0 0 14 14", width: size, height: size, "aria-hidden": true } as const;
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
          <circle cx="7" cy="7" r="1.5" fill="currentColor" />
        </svg>
      );
    case "done":
    case "canceled":
      return (
        <svg {...props}>
          <circle {...RING} />
          <path {...MARK} d={look.icon === "done" ? CHECK : CROSS} />
        </svg>
      );
  }
}

/**
 * No group's, in --faint, where a session's tag goes, to give it one, and the picker's first look (none): the tag's outline alone,
 * no hole (the user's call, Dec 23: "dont include the loop hole thing for the blank tag; and the dashes could really look
 * better"), its line the status rings' (1.5), in ten even dashes (1.8 long, 1.5 apart), one centered on its square corner and
 * one on its tip, so they fall alike either side of it.
 */
export function BlankTagIcon({ size = 14 }: { size?: number }) {
  return (
    <svg className="group-icon blank" viewBox="0 0 14 14" width={size} height={size} fill="none" stroke="currentColor" aria-hidden>
      <path d={TAG} strokeWidth={1.5} pathLength={20} strokeDasharray="1.1 0.9" strokeDashoffset={-0.53} />
    </svg>
  );
}
