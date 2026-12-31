import clsx from "clsx";
import type { ComponentProps } from "react";
import { TriggerIcon } from "../stateIcons";
import { Tip } from "../Tip";

/**
 * What a session's or a PR bot's mark says pointed at (Mathew's call, Dec 31: "there's no tooltip ... there should be a tooltip";
 * none from Andrew's call of Dec 29 till then): what the bolt is, in a word. When each runs is said to a screen reader (`words`).
 */
export const TRIGGERS_TIP = "Triggers";

/**
 * What sets a session or a PR bot off, wherever it's named: its bolt after its name, named by its tooltip (its menu's `tip`: the
 * menu's own, so it's never over the menu), when or on what (`words`) said to a screen reader; clicked, to change it.
 */
export function TriggerButton({ words, className, ...props }: { words: string } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label="Triggers" aria-description={words} {...props} className={clsx("row-button trigger-mark", className)}>
      <TriggerIcon size={12} />
    </button>
  );
}

/** One that isn't yours to change: its bolt and tooltip, no button. */
export const TriggerSign = ({ words }: { words: string }) => (
  <Tip label={TRIGGERS_TIP}>
    <span role="img" aria-label="Triggers" aria-description={words} className="trigger-mark trigger-sign">
      <TriggerIcon size={12} />
    </span>
  </Tip>
);
