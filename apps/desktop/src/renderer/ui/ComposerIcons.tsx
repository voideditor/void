import clsx from "clsx";
import type { ComponentProps } from "react";

/**
 * An input box's own marks, Send's arrow, its +, Stop's square and dictation's microphone (docs/design.md, An input box's marks),
 * and the chat's way back down: ours, not lucide's (the user's call, Dec 31: "this icon looks really shitty ... custom make those";
 * Mathew's, Jan 1, of Send's: "with the custom icon we made", lucide's for a day). Each for 16, its box, in a circle 26 across
 * (the mic for 20), a unit of their grid a pixel, their lines 2 wide with round caps and joins: the one width whose edges fall on
 * whole pixels at 1x and at 2x; the two arrows' 1.75 (Mathew's call, Jan 1: "slightly thinner fill"). Each about its box's middle,
 * so they sit level, side by side. Drawn at another size, their lines scale with them.
 */
type IconProps = Omit<ComponentProps<"svg">, "children"> & {
  /** Its box, in pixels: what it's drawn for, unless given. */
  size?: number | string;
};

const LINES = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;
/** Send's arrow, and the way back down's, its turned over: a little lighter than the marks beside them. */
const ARROW = { ...LINES, strokeWidth: 1.75 } as const;

/**
 * Send: an arrow up, its shaft 8 long, its head at 45°, its arms 3.5 across and as far down: 9 across, 10 tall, as much room over
 * it as under, in its solid circle (or its faint one, with nothing to send).
 */
export function SendIcon({ size = 16, className, ...props }: IconProps) {
  return (
    <svg className={clsx("send-icon", className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden {...ARROW} {...props}>
      <path d="M8 12V4M4.5 7.5 8 4l3.5 3.5" />
    </svg>
  );
}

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
 * Dictation's microphone, drawn for 20 (Andrew's call, Jan 1: "keep the same size mic butotn we have before, it is very small"; a
 * 16 for a day): its capsule solid (5 by 9, its ends round), as Stop's square and Resume's triangle are, so it's a microphone at a
 * glance; its cradle a half circle about the capsule's lower end's middle, 1.5 clear of it all the way round, its arms a half up; a
 * stem. 12 across and 15 tall.
 */
export function MicIcon({ size = 20, className, ...props }: IconProps) {
  return (
    <svg className={clsx("mic-icon", className)} width={size} height={size} viewBox="0 0 20 20" aria-hidden {...LINES} {...props}>
      <rect x="7.5" y="2.5" width="5" height="9" rx="2.5" fill="currentColor" stroke="none" />
      <path d="M5 8.5V9a5 5 0 0 0 10 0v-.5M10 14v2.5" />
    </svg>
  );
}

/**
 * Stop, in Send's place while a reply goes: a square 10 across, its corners soft, on whole pixels; lucide's Square 12 till
 * then (Andrew's call, Jan 1: "make the stop icon slightly larger").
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
    <svg className={clsx("scroll-down-icon", className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden {...ARROW} {...props}>
      <path d="M8 4v8M4.5 8.5 8 12l3.5-3.5" />
    </svg>
  );
}
