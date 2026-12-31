import clsx from "clsx";
import type { ComponentProps } from "react";

/**
 * An input box's own two marks, Send's arrow and dictation's microphone (docs/design.md, Send and dictation's marks): ours, not
 * lucide's, drawn as a pair (the user's call, Dec 31: "this icon looks really shitty ... custom make those"; lucide's ArrowUp 20 and
 * Mic 16 till then). Both for 20, a unit of their grid a pixel, their lines 2 wide with round caps and joins: heavier than
 * lucide's (1.75 of its 24), as a mark cut out of a filled disc has to be to hold (a done step's check is too: StepDoneIcon), and
 * 2 the one width whose edges fall on whole pixels at 1x and at 2x, on a mark about its box's middle. Each about its box's
 * middle, 11 or 12 across, so they sit level, and as heavy as each other, side by side. Drawn at another size, their lines scale
 * with them.
 */
type IconProps = Omit<ComponentProps<"svg">, "children"> & {
  /** Its box, in pixels: 20, what it's drawn for. */
  size?: number | string;
};

const LINES = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/**
 * Send's arrow, up: a shaft 11 long and a head at 45°, its arms 4.5 across and as far down, 11 across and 13 tall in all, as
 * much room over it as under. In Send's disc, in the page's color.
 */
export function SendIcon({ size = 20, className, ...props }: IconProps) {
  return (
    <svg className={clsx("send-icon", className)} width={size} height={size} viewBox="0 0 20 20" aria-hidden {...LINES} {...props}>
      <path d="M10 15.5v-11M5.5 9 10 4.5l4.5 4.5" />
    </svg>
  );
}

/**
 * Dictation's microphone: its capsule solid (5 by 9, its ends round), as Send's disc is, and as Stop's square and Resume's
 * triangle are, so it's a microphone at a glance where an outlined one's inside would be 2 across; its cradle a half circle about
 * the capsule's lower end's middle, 1.5 clear of it all the way round, its arms a half up; a stem. 12 across and 15 tall.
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
 * A chat's way back down, scrolled up (docs/design.md, Scrolled up): Send's arrow turned over, nothing else changed (the user's
 * call, Dec 31: "please custom make the downarrow thing for scroll to bottom indicator, the icon"; lucide's ArrowDown 16 till
 * then), so the round button over an input box and Send in it, as big as each other, hold one arrow, down and up.
 */
export function ScrollDownIcon({ size = 20, className, ...props }: IconProps) {
  return (
    <svg className={clsx("scroll-down-icon", className)} width={size} height={size} viewBox="0 0 20 20" aria-hidden {...LINES} {...props}>
      <path d="M10 4.5v11M5.5 11 10 15.5l4.5-4.5" />
    </svg>
  );
}
