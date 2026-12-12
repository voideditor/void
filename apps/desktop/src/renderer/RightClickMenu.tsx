import clsx from "clsx";
import { Check, ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { cloneElement, createContext, useCallback, useContext, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { usePopupBounds } from "./popups";

/**
 * `key`: pressed while its menu's open (a submenu too), it's chosen. `keep`: chosen, the menu stays open, its entries changed
 * in place. `checked`: the one picked, or on. `heading`: the name of the group under it (`.menu-label`, docs/design.md).
 */
export type MenuEntry =
  | { label: string; run: () => void; key?: string; danger?: boolean; icon?: ReactNode; keep?: boolean; checked?: boolean }
  | { label: string; submenu: MenuEntry[]; icon?: ReactNode }
  | { heading: string }
  | "separator";

type Kit = typeof ContextMenu | typeof DropdownMenu;

/**
 * A menu's entries and its content's props, for a right-click menu and a ⋯ one alike (Radix's parts are the same). Once an
 * entry's chosen, the focus stays where it put it (a rename's input, say), not on what opened the menu; a picker's
 * (`back`) goes back to it, as a select's does.
 */
function useMenu(entries: MenuEntry[], kit: Kit, back = false) {
  const chosen = useRef(false);
  const bounds = usePopupBounds();
  const items = (list: MenuEntry[]): ReactNode[] =>
    list.map((entry, i) =>
      entry === "separator" ? (
        <kit.Separator key={i} className="menu-separator" />
      ) : "heading" in entry ? (
        <kit.Label key={`heading:${entry.heading}`} className="menu-label">
          {entry.heading}
        </kit.Label>
      ) : "submenu" in entry ? (
        <kit.Sub key={entry.label}>
          <kit.SubTrigger className="menu-item">
            {entry.icon}
            <span className="label">{entry.label}</span>
            <ChevronRight size={12} className="menu-sub-chevron" />
          </kit.SubTrigger>
          <kit.Portal>
            <kit.SubContent className="menu" sideOffset={2} alignOffset={-5} {...bounds}>
              {items(entry.submenu)}
            </kit.SubContent>
          </kit.Portal>
        </kit.Sub>
      ) : (
        <kit.Item
          key={entry.label}
          className={clsx("menu-item", entry.danger && "danger")}
          data-key={entry.key}
          aria-keyshortcuts={entry.key?.toUpperCase()}
          onSelect={(event) => {
            if (entry.keep) event.preventDefault();
            else chosen.current = true;
            entry.run();
          }}
        >
          {entry.icon}
          <span className="label">{entry.label}</span>
          {entry.checked && <Check size={12} className="menu-check" />}
          {entry.key && (
            <kbd className="menu-key" aria-hidden>
              {entry.key.toUpperCase()}
            </kbd>
          )}
        </kit.Item>
      ),
    );
  const content = {
    className: "menu",
    ...bounds,
    // An entry's key chooses it, as a click would, in the menu it's pressed in: this one, or a submenu (shown elsewhere, its keys come here).
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      const menu = event.target instanceof Element ? event.target.closest('[role="menu"]') : null;
      if (!menu) return;
      const item = menu.querySelector<HTMLElement>(`[data-key="${CSS.escape(event.key.toLowerCase())}"]`);
      if (!item) return;
      event.preventDefault();
      item.click();
    },
    onCloseAutoFocus(event: Event) {
      if (!chosen.current) return;
      chosen.current = false;
      if (!back) event.preventDefault();
    },
  };
  return { items: items(entries), content };
}

export function RightClickMenu({ entries, disabled, onOpenChange, children }: { entries: MenuEntry[]; disabled?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  const menu = useMenu(entries, ContextMenu);
  return (
    <ContextMenu.Root onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content {...menu.content}>{menu.items}</ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

const Shared = createContext<WeakMap<Element, () => MenuEntry[]> | null>(null);

/**
 * One right-click menu for every element inside with one (`MenuOn`), rather than one each: a long chat has hundreds.
 * Right-clicking one opens the innermost's; anywhere else, none.
 */
export function RightClickMenus({ children }: { children: ReactElement }) {
  const [menus] = useState(() => new WeakMap<Element, () => MenuEntry[]>());
  const [entries, setEntries] = useState<MenuEntry[]>([]);
  const menu = useMenu(entries, ContextMenu);
  return (
    <Shared.Provider value={menus}>
      <ContextMenu.Root>
        <ContextMenu.Trigger
          asChild
          onContextMenu={(event) => {
            for (let el = event.target instanceof Element ? event.target : null; el && el !== event.currentTarget; el = el.parentElement) {
              const of = menus.get(el);
              if (of) return setEntries(of());
            }
            event.preventDefault();
          }}
        >
          {children}
        </ContextMenu.Trigger>
        <ContextMenu.Portal>
          <ContextMenu.Content {...menu.content}>{menu.items}</ContextMenu.Content>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </Shared.Provider>
  );
}

/** `children`'s right-click menu, its entries made as it opens: the shared one around it (`RightClickMenus`), else its own. */
export function MenuOn({ entries, children }: { entries: () => MenuEntry[]; children: ReactElement<{ ref?: Ref<Element> }> }) {
  const menus = useContext(Shared);
  const latest = useRef(entries);
  latest.current = entries;
  const ref = useCallback(
    (el: Element | null) => {
      if (el) menus?.set(el, () => latest.current());
    },
    [menus],
  );
  if (!menus) return <RightClickMenu entries={entries()}>{children}</RightClickMenu>;
  return cloneElement(children, { ref });
}

/** `picker`: a pill's list, as Picker's is (6 under it, at least as wide, the focus back on it once one's picked). */
function Dropdown({ entries, open, onOpenChange, trigger, picker = false }: { entries: MenuEntry[]; open?: boolean; onOpenChange?: (open: boolean) => void; trigger: ReactElement; picker?: boolean }) {
  const menu = useMenu(entries, DropdownMenu, picker);
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={picker ? 6 : 4} {...menu.content} className={clsx(menu.content.className, picker && "pill-menu")}>
          {menu.items}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * A pill whose list is a menu, for a picker one of whose entries leads to more (the task box's project picker: New project's
 * menu, beside it): looks as Picker's does, `text` the one picked (its entry `checked`).
 */
export function PillMenu({ label, icon, text, entries, onOpenChange }: { label: string; icon: ReactNode; text: string; entries: MenuEntry[]; onOpenChange?: (open: boolean) => void }) {
  return (
    <Dropdown
      picker
      entries={entries}
      {...(onOpenChange && { onOpenChange })}
      trigger={
        <button type="button" className="pill" aria-label={label}>
          {icon}
          <span className="pill-label">{text}</span>
          <span className="pill-chevron" aria-hidden>
            <ChevronDown size={12} />
          </span>
        </button>
      }
    />
  );
}

/** New project's menu: from what it wraps, or opened from elsewhere (double-clicking under the projects). */
export function AnchoredMenu({ entries, open, onOpenChange, children }: { entries: MenuEntry[]; open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode }) {
  return <Dropdown entries={entries} open={open} onOpenChange={onOpenChange} trigger={<div>{children}</div>} />;
}

/** A row's ⋯ (or another icon, `children`, named `label`): the same menu as right-clicking it. */
export function MoreMenu({ entries, className = "row-button", label = "More", children = <Ellipsis size={14} /> }: { entries: MenuEntry[]; className?: string; label?: string; children?: ReactNode }) {
  return (
    <Dropdown
      entries={entries}
      trigger={
        <button type="button" className={className} aria-label={label}>
          {children}
        </button>
      }
    />
  );
}
