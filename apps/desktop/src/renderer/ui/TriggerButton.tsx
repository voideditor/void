import clsx from "clsx";
import type { ComponentProps } from "react";
import { TriggerIcon } from "../stateIcons";
import { Tip } from "../Tip";

/**
 * What sets a session or a PR bot off, wherever it's named: one icon after its name, its tooltip what it is (Andrew's call, Dec 28: "a 1-2
 * word tooltip on it that says what it is"), when or on what (`words`) said to a screen reader; clicked, to change it.
 */
export function TriggerButton({ words, className, ...props }: { words: string } & ComponentProps<"button">) {
  return (
    <Tip label="Triggers">
      <button type="button" aria-label="Triggers" aria-description={words} {...props} className={clsx("row-button trigger-mark", className)}>
        <TriggerIcon size={12} />
      </button>
    </Tip>
  );
}

/** One that isn't yours to change: its icon and tooltip, no button. */
export const TriggerSign = ({ words }: { words: string }) => (
  <Tip label="Triggers">
    <span role="img" aria-label="Triggers" aria-description={words} className="trigger-mark trigger-sign">
      <TriggerIcon size={12} />
    </span>
  </Tip>
);
