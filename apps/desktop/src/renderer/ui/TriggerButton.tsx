import clsx from "clsx";
import type { ComponentProps } from "react";
import { TriggerIcon } from "../stateIcons";

/** What sets a session or a PR bot off, wherever it's named: one icon after its name, its tooltip Triggers (given by what opens it: a Tip, or a Dropdown's), when or on what (`words`) said to a screen reader; clicked, to change it. */
export function TriggerButton({ words, className, ...props }: { words: string } & ComponentProps<"button">) {
  return (
    <button type="button" aria-label="Triggers" aria-description={words} {...props} className={clsx("row-button trigger-mark", className)}>
      <TriggerIcon size={12} />
    </button>
  );
}
