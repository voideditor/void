import clsx from "clsx";
import { ChevronDown } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { usePopupBounds } from "../popups";

export interface SplitChoice<T extends string> {
  value: T;
  /** The button's words while it's the one picked. */
  label: string;
  /** Its name in the menu. */
  option: string;
  /** What it does, a line under its name in the menu. */
  description?: string;
}

/**
 * A button with its choices beside it (docs/design.md, Split button): clicked, it does the one picked, saying so; its arrow
 * opens a menu of them (each its name, and what it does under it; the one picked by its background, as every menu's), and
 * picking one changes what it does.
 */
export function SplitButton<T extends string>({ value, choices, label, disabled = false, menuLabel, className, onChange, onClick }: {
  value: T;
  choices: SplitChoice<T>[];
  /** Its words, if not the picked one's own. */
  label?: string;
  /** Its words not to be clicked (what's picked does it unasked); its arrow still opens its choices. */
  disabled?: boolean;
  /** Its arrow's name. */
  menuLabel: string;
  className?: string;
  onChange: (value: T) => void;
  onClick: () => void;
}) {
  const bounds = usePopupBounds();
  const picked = choices.find((c) => c.value === value) ?? choices[0];
  return (
    <span className={clsx("split-button", className)}>
      <button type="button" className="split-button-main" disabled={disabled} onClick={onClick}>
        {label ?? picked?.label}
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="split-button-more" aria-label={menuLabel}>
            <ChevronDown size={12} />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className="menu" align="end" sideOffset={4} {...bounds}>
            <DropdownMenu.RadioGroup value={value} onValueChange={(next) => {
              const choice = choices.find((c) => c.value === next);
              if (choice) onChange(choice.value);
            }}>
              {choices.map((c) => (
                <DropdownMenu.RadioItem key={c.value} value={c.value} className="menu-item">
                  <span className="menu-text">
                    <span className="label">{c.option}</span>
                    {c.description && <span className="menu-description">{c.description}</span>}
                  </span>
                </DropdownMenu.RadioItem>
              ))}
            </DropdownMenu.RadioGroup>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </span>
  );
}
