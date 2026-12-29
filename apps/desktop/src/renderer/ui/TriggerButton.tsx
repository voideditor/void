import clsx from "clsx";
import type { ComponentProps } from "react";
import { TriggerIcon } from "../stateIcons";

/**
 * What sets a session or a PR bot off, wherever it's named: one icon after its name, no tooltip (Andrew's call, Dec 29: "remove the Triggers
 * tooltips"), when or on what (`words`) said to a screen reader; clicked, to change it.
 */
export function TriggerButton({ words, className, ...props }: { words: string } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label="Triggers" aria-description={words} {...props} className={clsx("row-button trigger-mark", className)}>
      <TriggerIcon size={12} />
    </button>
  );
}

/** One that isn't yours to change: its icon, no button. */
export const TriggerSign = ({ words }: { words: string }) => (
  <span role="img" aria-label="Triggers" aria-description={words} className="trigger-mark trigger-sign">
    <TriggerIcon size={12} />
  </span>
);
