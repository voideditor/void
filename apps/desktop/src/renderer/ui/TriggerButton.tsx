import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";

/**
 * What runs a session or a PR bot by itself, wherever it's named: its icon after its name (a session's schedule's repeat, a PR bot's pull
 * request: Mathew's call, Dec 31, "no wifi-looking icon anywhere"), no tooltip (Andrew's calls, Dec 27: "remove the Triggers and history
 * tooltips"; Dec 29: "remove the Triggers tooltips"; Mathew's choice, Dec 31, over his ask that day for one): what it is (`label`) and
 * when or on what (`words`) said to a screen reader; clicked, to change it.
 */
export function TriggerButton({ label, words, icon, className, ...props }: { label: string; words: string; icon: ReactNode } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label={label} aria-description={words} {...props} className={clsx("row-button trigger-mark", className)}>
      {icon}
    </button>
  );
}

/** One that isn't yours to change: its icon, no button. */
export const TriggerSign = ({ label, words, icon }: { label: string; words: string; icon: ReactNode }) => (
  <span role="img" aria-label={label} aria-description={words} className="trigger-mark trigger-sign">
    {icon}
  </span>
);
