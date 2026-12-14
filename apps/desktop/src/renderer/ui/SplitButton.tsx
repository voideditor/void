import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useState, type ReactNode } from "react";
import { usePopupBounds } from "../popups";
import { Keys } from "./Keys";

export interface SplitChoice<T extends string> {
  value: T;
  /** The button's words while it's the one picked. */
  label: string;
  /** Its name in the menu. */
  option: string;
  /** What it does, under its name in the menu, starting with what it does ("Opens a PR, then stops"). */
  description: string;
}

/**
 * A button with its choices beside it (docs/design.md, Split button): clicked, it does the one picked, saying so (its icon
 * before its words, if it has one); its arrow opens a menu of them as Claude's mode menu is: its heading, then each its name
 * with its key (1, 2, 3…) at its right and what it does under it, the one picked by its background; a key, or a click,
 * picks one, which changes what it does.
 */
export function SplitButton<T extends string>({ value, choices, label, icon, backdrop, disabled = false, menuLabel, heading, className, onChange, onClick }: {
  value: T;
  choices: SplitChoice<T>[];
  /** Its words, if not the picked one's own. */
  label?: string;
  /** Before its words. */
  icon?: ReactNode;
  /** Behind its words and arrow, filling it (Auto-merge's static). */
  backdrop?: ReactNode;
  /** Its words not to be clicked (what's picked does it unasked); its arrow still opens its choices. */
  disabled?: boolean;
  /** Its arrow's name. */
  menuLabel: string;
  /** Over its choices in the menu. */
  heading: string;
  className?: string;
  onChange: (value: T) => void;
  onClick: () => void;
}) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const picked = choices.find((c) => c.value === value) ?? choices[0];
  const choose = (choice: SplitChoice<T> | undefined) => {
    if (choice) onChange(choice.value);
  };
  return (
    <span className={clsx("split-button", className)}>
      {backdrop}
      <button type="button" className="split-button-main" disabled={disabled} onClick={onClick}>
        {icon}
        {label ?? picked?.label}
      </button>
      <DropdownMenu.Root open={open} onOpenChange={setOpen}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="split-button-more" aria-label={menuLabel}>
            <ChevronDown size={12} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            className="menu"
            align="end"
            sideOffset={4}
            {...bounds}
            onKeyDown={(e) => {
              const choice = /^[1-9]$/.test(e.key) ? choices[Number(e.key) - 1] : undefined;
              if (!choice) return;
              e.preventDefault();
              choose(choice);
              setOpen(false);
            }}
          >
            <DropdownMenu.Label className="menu-label">{heading}</DropdownMenu.Label>
            <DropdownMenu.RadioGroup value={value} onValueChange={(next) => choose(choices.find((c) => c.value === next))}>
              {choices.map((c, i) => (
                <DropdownMenu.RadioItem key={c.value} value={c.value} className="menu-item menu-choice">
                  <span className="menu-choice-words">
                    <span className="label">{c.option}</span>
                    <span className="menu-description">{c.description}</span>
                  </span>
                  <Keys keys={String(i + 1)} className="menu-key" />
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  );
}
