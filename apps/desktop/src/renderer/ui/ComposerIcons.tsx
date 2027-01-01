import clsx from "clsx";
import type { ComponentProps } from "react";

/**
 * An input box's own marks, its +, Stop's square and dictation's microphone (docs/design.md, An input box's marks), and the
 * chat's way back down: ours, not lucide's (the user's call, Dec 31: "this icon looks really shitty ... custom make those").
 * Send's arrow is lucide's again (Andrew's call, Jan 1). Each for 16, in a button 24 across (--control-sm), a unit of their grid
 * a pixel, their lines 2 wide with round caps and joins: the one width whose edges fall on whole pixels at 1x and at 2x, its
 * straight lines on whole pixels of the 16. Each about its box's middle, 9 or 10 across, so they sit level, side by side. Drawn
 * at another size, their lines scale with them.
 */
type IconProps = Omit<ComponentProps<"svg">, "children"> & {
  /** Its box, in pixels: 16, what it's drawn for. */
  size?: number | string;
};

const LINES = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/**
 * The box's +, what it adds: two lines crossing, 8 long, 10 across with their caps, as heavy as the mic (the
 * user's call, Jan 1: "need these buttons to be very perfectly aligned nothing weird, pixel perfect"; lucide's Plus 16 till then,
 * its lines 1.2). lucide's stays everywhere else.
 */
export function PlusIcon({ size = 16, className, ...props }: IconProps) {
  return (
    <svg className={clsx("plus-icon", className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden {...LINES} {...props}>
      <path d="M8 4v8M4 8h8" />
    </svg>
  );
}

/**
 * Dictation's microphone: its capsule solid (4 by 7, its ends round), as Stop's square and Resume's triangle are, so
 * it's a microphone at a glance; its cradle a half circle about the capsule's lower end's middle, 1 clear of it
 * all the way round, its arms a half up; a stem. 10 across and 12 tall.
 */
export function MicIcon({ size = 16, className, ...props }: IconProps) {
  return (
    <svg className={clsx("mic-icon", className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden {...LINES} {...props}>
      <rect x="6" y="2" width="4" height="7" rx="2" fill="currentColor" stroke="none" />
      <path d="M4 6.5V7a4 4 0 0 0 8 0v-.5M8 11v2" />
    </svg>
  );
}

/**
 * Stop, in Send's place while a reply goes: a square 10 across, its corners soft, on whole pixels; as large in its 24 as lucide's
 * Square 12 was in 28 (Andrew's call, Jan 1: "make the stop icon slightly larger").
 */
export function StopIcon({ size = 16, className, ...props }: IconProps) {
  return (
    <svg className={clsx("stop-icon", className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden {...props}>
      <rect x="3" y="3" width="10" height="10" rx="2" fill="currentColor" />
    </svg>
  );
}

/**
 * A chat's way back down, scrolled up (docs/design.md, Scrolled up): an arrow, its shaft 8 long, its head at 45°, 9 across and
 * 10 tall in all (the user's call, Dec 31: "please custom make the downarrow thing for scroll to bottom indicator, the icon";
 * lucide's ArrowDown 16 till then).
 */
export function ScrollDownIcon({ size = 16, className, ...props }: IconProps) {
  return (
    <svg className={clsx("scroll-down-icon", className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden {...LINES} {...props}>
      <path d="M8 4v8M4.5 8.5 8 12l3.5-3.5" />
    </svg>
  );
}
