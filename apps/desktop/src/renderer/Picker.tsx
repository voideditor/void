import { Command } from "cmdk";
import { ChevronDown } from "lucide-react";
import { Popover, Select } from "radix-ui";
import { useRef, useState, type ReactNode } from "react";
import { MENU_INSET, usePopupBounds, type Align } from "./popups";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

interface Option {
  value: string;
  label: string;
  /** Before the label in the list. */
  icon?: ReactNode;
  /** The keys that do it, at its right in the list: one key (a priority's 0 to 4) also picks it while the list's open. */
  keys?: string | undefined;
  /** What it does, where its name doesn't say: its tooltip, at its right, while it's pointed at (docs/design.md, Menu). */
  tip?: string;
  /** A searched list's row: its name read out, where picking it does more than its label says (a chat's branch: Switch to …). */
  name?: string;
}

/**
 * The text box typed in as a picker opened (a board's or a chat's box): its focus back there as it shuts, its cursor where it
 * was, never the pill's (the user's call, Dec 20: "clicking session/reviewbot/repeats shouldnt unfocos it").
 */
function useBackToTyping() {
  const typing = useRef<HTMLElement | null>(null);
  return {
    remember: () => {
      const was = document.activeElement;
      typing.current = was instanceof HTMLElement && was.matches("textarea, input:not([type]), input[type='text'], [contenteditable='true']") ? was : null;
    },
    restore: (e: Event) => {
      const field = typing.current;
      typing.current = null;
      if (!field?.isConnected) return;
      e.preventDefault();
      field.focus({ preventScroll: true });
    },
  };
}

interface PickerProps {
  label: string;
  icon?: ReactNode;
  value: string;
  placeholder?: string;
  options?: Option[];
  groups?: { label: string; options: Option[] }[];
  onChange: (value: string) => void;
  align?: Align;
  waiting?: boolean;
  instead?: (() => void) | undefined;
}

/**
 * A pill-shaped dropdown: `options`, or `groups` of them, each under its heading. Its list, as every menu: the one picked by
 * its background (--selected), darker than the one pointed at's, no check. `align`: which edge of the pill it lines up with,
 * its left unless the pill's at the right of what it's in. Never disabled or dimmed (docs/design.md, Settings): `waiting`,
 * its value being read or saved, a click does nothing more; `instead`, nothing to pick from it now, what a click does in its
 * list's place (says why, or goes to what's missing: Default model with no provider, Providers' list to add one).
 */
export function Picker({ label, icon, value, placeholder, options = [], groups = [], onChange, align = "start", waiting = false, instead }: PickerProps) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const back = useBackToTyping();
  const all = [...options, ...groups.flatMap((g) => g.options)];
  const opened = (next: boolean) => {
    if (next && waiting) return;
    if (next && instead) return instead();
    if (next) back.remember();
    setOpen(next);
  };
  const item = ({ value, label, icon, keys, tip }: Option) => (
    <Select.Item key={value} value={value} className="menu-item">
      {icon}
      {/* Radix drops a class given to ItemText itself, so it's on the span it renders. */}
      <Select.ItemText asChild>
        <span className="label">{label}</span>
      </Select.ItemText>
      {keys && <Keys keys={keys} className="menu-key" hidden />}
      {/* Pointed at over all of it, not on the item itself: a tooltip's trigger there would take its picked state and its focus. */}
      {tip && (
        <Tip label={tip} side="right" offset={6 + MENU_INSET}>
          <span className="menu-item-tip" aria-hidden />
        </Tip>
      )}
    </Select.Item>
  );
  return (
    // Picked only from its list: a key typed while the pill has the focus (it's back on it once one's picked) picks nothing
    // (Radix's would, by its first letter); it goes to the chat's input box, as one typed on any button does (typeIntoChat).
    <Select.Root value={value} onValueChange={(next) => open && onChange(next)} open={open} onOpenChange={opened}>
      <Select.Trigger className="pill" aria-label={label} aria-busy={waiting || undefined}>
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
          onCloseAutoFocus={back.restore}
          // An option's one key picks it, as in every menu (not Radix's search by its first letters).
          onKeyDown={(e) => {
            // Escape shuts it with an option's tooltip showing too (the tooltip, over it, would take Escape alone).
            if (e.key === "Escape") {
              setOpen(false);
              return;
            }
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

/**
 * A pill with a searchable list. Match the displayed names only, never the underlying values (worktree paths). `tip`: what
 * picking does, where its name doesn't say (a chat's branch's), its tooltip at its right, held while its menu's open. `onWarm`: it's about to open (pointed at, or
 * focused), for choices read as it opens to be read by then (useBranchPicker).
 */
export function SearchPicker({ label, icon, value, options, onChange, onOpenChange, onWarm, search, empty, tip }: {
  label: string;
  icon: ReactNode;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  onOpenChange: ((open: boolean) => void) | undefined;
  onWarm?: (() => void) | undefined;
  search: string;
  empty: string;
  tip?: string;
}) {
  const bounds = usePopupBounds();
  const [open, show] = useState(false);
  const back = useBackToTyping();
  // With async choices even a single checkout needs the searchable menu to load the other branches.
  if (!onOpenChange && options.length < 2) return <Picker label={label} icon={icon} value={value} options={options} onChange={onChange} />;
  const setOpen = (next: boolean) => {
    show(next);
    onOpenChange?.(next);
  };
  const pick = (next: string) => {
    setOpen(false);
    if (next !== value) onChange(next);
  };
  const trigger = (
    // Popover opens on click, after the trigger takes focus, so remember the field on press. Its state its menu's, never its
    // tooltip's, which a Tip round it would put in its place: its background while its menu's open goes by it.
    <Popover.Trigger className="pill" aria-label={label} data-state={open ? "open" : "closed"} onPointerEnter={onWarm} onFocus={onWarm} onPointerDown={back.remember}>
      {icon}
      <span className="pill-label">{options.find((o) => o.value === value)?.label}</span>
      <ChevronDown size={12} className="pill-chevron" />
    </Popover.Trigger>
  );
  return (
    <Popover.Root modal open={open} onOpenChange={setOpen}>
      {/* What picking does, at its right: there while it's pointed at, and all the while its menu's open (the user's call). */}
      {tip ? <Tip label={tip} side="right" held={open}>{trigger}</Tip> : trigger}
      <Popover.Portal>
        <Popover.Content asChild aria-label={label} align="start" sideOffset={6} {...bounds} onCloseAutoFocus={back.restore}>
          <Command className="menu select-menu command" label={search} defaultValue={value}
            filter={(_, query, keywords) => keywords?.[0]?.toLowerCase().includes(query.trim().toLowerCase()) ? 1 : 0}>
            <Command.Input className="command-input" placeholder={search} />
            {/* As tall as its rows unfiltered (each a menu item's, 24), so the search stays put as they're filtered. */}
            <Command.List className="command-list" style={{ height: `calc(${options.length} * var(--control-sm))` }}>
              <Command.Empty className="command-empty">{empty}</Command.Empty>
              {options.map((o) => (
                <Command.Item key={o.value} value={o.value} keywords={[o.label]} aria-label={o.name} className="menu-item" data-checked={o.value === value || undefined} onSelect={() => pick(o.value)}>
                  {o.icon}
                  <span className="label">{o.label}</span>
                </Command.Item>
              ))}
            </Command.List>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
