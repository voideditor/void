import clsx from "clsx";
import type { ComponentProps, ReactNode } from "react";
import { Tip } from "../Tip";

/**
 * What runs a session or a PR bot by itself, wherever it's named: its icon after its name (a session's schedule's repeat, a PR bot's pull
 * request: Mathew's calls, Dec 31, "no wifi-looking icon anywhere", "there should be a tooltip"), named by its tooltip (`label`, its
 * menu's `tip`: the menu's own, so it's never over the menu), when or on what (`words`) said to a screen reader; clicked, to change it.
 */
export function TriggerButton({ label, words, icon, className, ...props }: { label: string; words: string; icon: ReactNode } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label={label} aria-description={words} {...props} className={clsx("row-button trigger-mark", className)}>
      {icon}
    </button>
  );
}

/** One that isn't yours to change: its icon and tooltip, no button. */
export const TriggerSign = ({ label, words, icon }: { label: string; words: string; icon: ReactNode }) => (
  <Tip label={label}>
    <span role="img" aria-label={label} aria-description={words} className="trigger-mark trigger-sign">
      {icon}
    </span>
  </Tip>
);
