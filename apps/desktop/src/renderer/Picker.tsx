import { ChevronDown } from "lucide-react";
import { Select } from "radix-ui";
import { useState, type ReactNode } from "react";
import { usePopupBounds, type Align } from "./popups";
import { Keys } from "./ui/Keys";

interface Option {
  value: string;
  label: string;
  /** Before the label in the list. */
  icon?: ReactNode;
  /** The keys that do it, at its right in the list: one key (a priority's 0 to 4) also picks it while the list's open. */
  keys?: string | undefined;
  /** Not to be picked yet (at 40%, as a disabled button is). */
  disabled?: boolean;
}

/**
 * A pill-shaped dropdown: `options`, or `groups` of them, each under its heading. Its list, as every menu: the one picked by
 * its background (--selected), darker than the one pointed at's, no check. `align`: which edge of the pill it lines up with,
 * its left unless the pill's at the right of what it's in.
 */
export function Picker({ label, icon, value, placeholder, options = [], groups = [], onChange, align = "start" }: {
  label: string;
  icon?: ReactNode;
  value: string;
  placeholder?: string;
  options?: Option[];
  groups?: { label: string; options: Option[] }[];
  onChange: (value: string) => void;
  align?: Align;
}) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const all = [...options, ...groups.flatMap((g) => g.options)];
  const item = ({ value, label, icon, keys, disabled }: Option) => (
    <Select.Item key={value} value={value} className="menu-item" disabled={disabled}>
      {icon}
      {/* Radix drops a class given to ItemText itself, so it's on the span it renders. */}
      <Select.ItemText asChild>
        <span className="label">{label}</span>
      </Select.ItemText>
      {keys && <Keys keys={keys} className="menu-key" hidden />}
    </Select.Item>
  );
  return (
    <Select.Root value={value} onValueChange={onChange} open={open} onOpenChange={setOpen}>
      <Select.Trigger className="pill" aria-label={label}>
        {icon}
        <span className="pill-label"><Select.Value placeholder={placeholder} /></span>
        <Select.Icon className="pill-chevron"><ChevronDown size={12} /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          className="menu select-menu"
          position="popper"
          side="bottom"
          align={align}
          sideOffset={6}
          {...bounds}
          // An option's one key picks it, as in every menu (not Radix's search by its first letters).
          onKeyDown={(e) => {
            const option = !e.metaKey && !e.ctrlKey && !e.altKey ? all.find((o) => o.keys === e.key) : undefined;
            if (!option) return;
            e.preventDefault();
            onChange(option.value);
            setOpen(false);
          }}
        >
          <Select.Viewport>
            {options.map(item)}
            {groups
              .filter((g) => g.options.length > 0)
              .map((g, i) => (
                <Select.Group key={g.label}>
                  {(options.length > 0 || i > 0) && <Select.Separator className="menu-separator" />}
                  <Select.Label className="menu-label">{g.label}</Select.Label>
                  {g.options.map(item)}
                </Select.Group>
              ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
