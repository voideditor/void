import clsx from "clsx";
import { ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { cloneElement, createContext, useCallback, useContext, useRef, useState, type ComponentProps, type KeyboardEvent, type PointerEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { MENU_INSET, usePopupBounds, type Align } from "./popups";
import { useStableCallbacks } from "./queries";
import { Keys } from "./ui/Keys";

/**
 * `detail`: what it's on, at its right, faint (a commit's hash and when, a file's folder and lines); `id`, its own when
 * its label may not be (two commits of one subject).
 * `key`: pressed while its menu's open (a submenu too), it's chosen. `keep`: chosen, the menu stays open, its entries changed
 * in place. `checked`: the one picked, or on (its background says so, as in every menu: no check). `read`: what it shows,
 * read as it's reached (pointed at, or by the keyboard), so it's drawn whole as it's chosen. `heading`: the name of the group
 * under it (`.menu-label`, docs/design.md). `empty`: a group with nothing in it saying so (No pull requests), in its first
 * entry's place, as tall, its words where an entry's are, in --muted, but no entry: nothing to point at or pick (Empty).
 */
export type MenuEntry =
  | { label: string; run: () => void; key?: string; danger?: boolean; icon?: ReactNode; keep?: boolean; checked?: boolean; disabled?: boolean; detail?: ReactNode; id?: string; read?: () => void }
  | { label: string; submenu: MenuEntry[]; icon?: ReactNode }
  // Fields of its own in the menu (a recurring task's schedule): what's typed or picked in it stays in it.
  | { panel: ReactNode; id: string }
  | { heading: string }
  | { empty: string }
  | "separator";

type Kit = typeof ContextMenu | typeof DropdownMenu;

/** The menu a panel's in (a right-click one or a ⋯ one): its buttons are that menu's entries (MenuButton). */
const KitOf = createContext<Kit>(DropdownMenu);

/**
 * In a menu's panel, a button that does what it says and closes the menu, as its entries do: one of them (pointed at,
 * --hover's film; Enter picks it too). Repeats' Save, say.
 */
export function MenuButton({ label, onSelect }: { label: string; onSelect: () => void }) {
  const kit = useContext(KitOf);
  return (
    <kit.Item className="button primary small menu-button" onSelect={onSelect}>
      {label}
    </kit.Item>
  );
}

/** Where the pointer left a submenu's entry, heading for it (at the entry's right, or its left), and when. */
export type Heading = { x: number; y: number; right: boolean; at: number };
/** A menu's way to a submenu, while there is one. */
type Way = { current: Heading | null };

/** How long the pointer may take getting to a submenu it's heading for, the entries it crosses on the way staying dark. */
const HEADING_MS = 300;

/**
 * A move over an entry with the pointer on its way to the submenu it left an entry for: more across, toward it, than up or
 * down, and soon. Then the entry stays dark (the submenu open); else the way's forgotten and the entry lights at once.
 */
function onTheWay(level: Way, e: PointerEvent): boolean {
  const way = level.current;
  if (!way) return false;
  const across = (e.clientX - way.x) * (way.right ? 1 : -1);
  // Where it left (the next entry's first move is there too) counts as on its way; straight up or down, not.
  if (across >= 0 && across * 2 >= Math.abs(e.clientY - way.y) && performance.now() - way.at < HEADING_MS) return true;
  level.current = null;
  return false;
}

/** What's waiting for the way to a submenu to be over, by its entry: one each. */
const settling = new WeakMap<HTMLElement, number>();

/**
 * An entry the pointer's crossing on its way to a submenu, once the way's over (HEADING_MS after it left the submenu's entry):
 * still under the pointer, it's not crossing it but resting on it, so it gets its due: lit (Radix's highlight is the focus,
 * which shuts the other submenu) and `then`, a submenu's entry's own opened. Else the pointer moved on, and nothing's done.
 */
function settle(level: Way, entry: HTMLElement, then?: () => void) {
  const way = level.current;
  if (!way) return;
  window.clearTimeout(settling.get(entry));
  const wait = Math.max(0, HEADING_MS - (performance.now() - way.at)) + 10;
  settling.set(
    entry,
    window.setTimeout(() => {
      settling.delete(entry);
      if (!entry.isConnected || !entry.matches(":hover")) return;
      level.current = null;
      entry.focus({ preventScroll: true });
      then?.();
    }, wait),
  );
}

/**
 * An entry's pointer moves, and its leaving: none taken while the pointer's on its way to a submenu (its entry stays lit, the
 * submenu open: left, Radix would give the menu the focus, which shuts the submenu); come to rest on it, it lights once the
 * way's over (settle).
 */
const steady = (level: Way) => (e: PointerEvent<HTMLElement>) => {
  if (e.pointerType !== "mouse" || !onTheWay(level, e)) return;
  e.preventDefault();
  if (e.type === "pointermove") settle(level, e.currentTarget);
};

/**
 * A submenu open the moment its entry's pointed at (Radix waits 100ms), its entry lit; the pointer gone anywhere but its
 * submenu, the entry it's over lights at once (of Radix's 300ms, in which the entries the pointer crosses stay dark, only a
 * pointer heading across to the submenu keeps any: onTheWay). `level`, its menu's way to a submenu (none: Radix's own).
 */
export function useInstantSub(levelRef: Way | null, onOpenChange?: (open: boolean) => void) {
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const change = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const trigger = {
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (e.pointerType !== "mouse" || e.currentTarget.hasAttribute("data-disabled")) return;
      if (levelRef) {
        // Its menu's own way to a submenu: none of Radix's taken. Crossed on the way to another's, it opens if the pointer
        // comes to rest on it (settle).
        e.preventDefault();
        if (onTheWay(levelRef, e)) return settle(levelRef, e.currentTarget, () => change(true));
        e.currentTarget.focus({ preventScroll: true });
      }
      // With Radix's way, the move's Radix's too: it lights the entry, and its menu keeps track of which way the pointer's
      // going, which its way to the submenu goes by once the pointer's left the entry. (Taken here, the menu would still have
      // the way the pointer came in by, and shut the submenu whenever that wasn't toward it.)
      if (!open) change(true);
    },
    onPointerLeave(e: PointerEvent<HTMLElement>) {
      if (e.pointerType !== "mouse" || !levelRef) return;
      e.preventDefault();
      const sub = content.current?.getBoundingClientRect();
      if (open && sub) levelRef.current = { x: e.clientX, y: e.clientY, right: sub.left >= e.currentTarget.getBoundingClientRect().left, at: performance.now() };
    },
  };
  return { open, onOpenChange: change, trigger, content };
}

/** A menu's entry with entries of its own: its row, and beside it its submenu, open the moment it's pointed at. */
function SubEntry({ entry, kit, level, render }: { entry: Extract<MenuEntry, { submenu: MenuEntry[] }>; kit: Kit; level: Way; render: (level: Way) => (entry: MenuEntry, i: number) => ReactNode }) {
  const bounds = usePopupBounds();
  const [own] = useState<Way>(() => ({ current: null }));
  const sub = useInstantSub(level);
  return (
    <kit.Sub open={sub.open} onOpenChange={sub.onOpenChange}>
      <kit.SubTrigger className="menu-item" {...sub.trigger}>
        {entry.icon}
        <span className="label">{entry.label}</span>
        <ChevronRight size={12} className="menu-sub-chevron" />
      </kit.SubTrigger>
      <kit.Portal>
        <kit.SubContent ref={sub.content} className="menu" sideOffset={2} alignOffset={-MENU_INSET} {...bounds}>
          {entry.submenu.map(render(own))}
        </kit.SubContent>
      </kit.Portal>
    </kit.Sub>
  );
}

/**
 * A menu's entries and its content's props, for a right-click menu and a ⋯ one alike (Radix's parts are the same). Once an
 * entry's chosen, the focus stays where it put it (a rename's input, say), not on what opened the menu; a picker's
 * (`back`) goes back to it, as a select's does.
 */
function useMenu(entries: MenuEntry[], kit: Kit, back = false) {
  const chosen = useRef(false);
  const [top] = useState<Way>(() => ({ current: null }));
  // Each menu's entries, with its own way to a submenu (`level`): a submenu's entries, its own.
  const render = (level: Way) => {
    const item = (entry: MenuEntry, i: number): ReactNode => {
      if (entry === "separator") return <kit.Separator key={i} className="menu-separator" />;
      if ("panel" in entry) {
        return (
          <KitOf.Provider key={entry.id} value={kit}>
            <div>{entry.panel}</div>
          </KitOf.Provider>
        );
      }
      if ("heading" in entry) {
        return (
          <kit.Label key={`heading:${entry.heading}`} className="menu-label">
            {entry.heading}
          </kit.Label>
        );
      }
      if ("empty" in entry) {
        return (
          <div key={`empty:${entry.empty}`} className="menu-item empty">
            <span className="label">{entry.empty}</span>
          </div>
        );
      }
      if ("submenu" in entry) return <SubEntry key={entry.label} entry={entry} kit={kit} level={level} render={render} />;
      return (
        <kit.Item
          key={entry.id ?? entry.label}
          onPointerMove={steady(level)}
          onPointerLeave={steady(level)}
          className={clsx("menu-item", entry.danger && "danger")}
          disabled={entry.disabled}
          data-key={entry.key}
          data-checked={entry.checked || undefined}
          aria-keyshortcuts={entry.key?.toUpperCase()}
          onPointerEnter={entry.read}
          onFocus={entry.read}
          onSelect={(event) => {
            if (entry.keep) event.preventDefault();
            else chosen.current = true;
            entry.run();
          }}
        >
          {entry.icon}
          <span className="label">{entry.label}</span>
          {entry.detail !== undefined && <span className="menu-value">{entry.detail}</span>}
          {entry.key && <Keys keys={entry.key.toUpperCase()} className="menu-key" hidden />}
        </kit.Item>
      );
    };
    return item;
  };
  // Where it stays is read by its content as it opens (ContextContent, DropdownContent).
  const content = {
    className: "menu",
    // An entry's key chooses it, as a click would, in the menu it's pressed in: this one, or a submenu (shown elsewhere, its
    // keys come here). A submenu open from the entry the focus is on (opened by the pointer: the focus stays on its entry)
    // takes them first, as it's the one shown.
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      const at = event.target instanceof Element ? event.target : null;
      const opened = at?.getAttribute("aria-expanded") === "true" ? document.getElementById(at.getAttribute("aria-controls") ?? "") : null;
      const keyed = `[data-key="${CSS.escape(event.key.toLowerCase())}"]`;
      const found = opened?.querySelector<HTMLElement>(keyed) ?? at?.closest('[role="menu"]')?.querySelector<HTMLElement>(keyed);
      if (!found) return;
      event.preventDefault();
      found.click();
    },
    onCloseAutoFocus(event: Event) {
      if (!chosen.current) return;
      chosen.current = false;
      if (!back) event.preventDefault();
    },
  };
  return { items: entries.map(render(top)), content };
}

/**
 * A menu's content, where it stays (usePopupBounds) read as it opens: a closed one reads nothing, so a long chat's hundreds
 * aren't all drawn again each time the browser comes beside it or goes.
 */
function ContextContent({ ref, ...props }: ComponentProps<typeof ContextMenu.Content>) {
  const bounds = usePopupBounds();
  return <ContextMenu.Content ref={ref} {...props} {...bounds} />;
}

function DropdownContent({ ref, ...props }: ComponentProps<typeof DropdownMenu.Content>) {
  const bounds = usePopupBounds();
  return <DropdownMenu.Content ref={ref} {...props} {...bounds} />;
}

export function RightClickMenu({ entries, disabled, onOpenChange, children }: { entries: MenuEntry[]; disabled?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }) {
  const menu = useMenu(entries, ContextMenu);
  return (
    <ContextMenu.Root onOpenChange={onOpenChange}>
      <ContextMenu.Trigger asChild disabled={disabled}>
        {children}
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextContent {...menu.content}>{menu.items}</ContextContent>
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
          <ContextContent {...menu.content}>{menu.items}</ContextContent>
        </ContextMenu.Portal>
      </ContextMenu.Root>
    </Shared.Provider>
  );
}

/** `children`'s right-click menu, its entries made as it opens: the shared one around it (`RightClickMenus`), else its own. */
export function MenuOn({ entries, children }: { entries: () => MenuEntry[]; children: ReactElement<{ ref?: Ref<Element> }> }) {
  const menus = useContext(Shared);
  const latest = useStableCallbacks({ entries });
  const ref = useCallback(
    (el: Element | null) => {
      if (el) menus?.set(el, latest.entries);
    },
    [menus, latest],
  );
  if (!menus) return <RightClickMenu entries={entries()}>{children}</RightClickMenu>;
  return cloneElement(children, { ref });
}

/**
 * A menu from `trigger`, or opened from elsewhere (`open`), lined up with its `align` edge. `picker`: a pill's list, as
 * Picker's is (6 under it, at least as wide, the focus back on it once one's picked).
 */
export function Dropdown({ entries, open, onOpenChange, trigger, align, picker = false }: { entries: MenuEntry[]; open?: boolean; onOpenChange?: (open: boolean) => void; trigger: ReactElement; align: Align; picker?: boolean }) {
  const menu = useMenu(entries, DropdownMenu, picker);
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownContent align={align} sideOffset={picker ? 6 : 4} {...menu.content} className={clsx(menu.content.className, picker && "pill-menu")}>
          {menu.items}
        </DropdownContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * A pill whose list is a menu, for a picker one of whose entries leads to more (the task box's project picker: New project's
 * menu, beside it): looks as Picker's does, `text` the one picked (its entry `checked`), its menu lined up as Picker's is.
 */
export function PillMenu({ label, icon, text, entries, onOpenChange, align = "start" }: { label: string; icon: ReactNode; text: string; entries: MenuEntry[]; onOpenChange?: (open: boolean) => void; align?: Align }) {
  return (
    <Dropdown
      picker
      align={align}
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

/**
 * A row's ⋯ (or another icon, `children`, named `label`): the same menu as right-clicking it, lined up with its right edge,
 * as a row's buttons are at its end (`align` start for one at a row's start).
 */
export function MoreMenu({ entries, className = "row-button", label = "More", align = "end", children = <Ellipsis size={14} /> }: { entries: MenuEntry[]; className?: string; label?: string; align?: Align; children?: ReactNode }) {
  return (
    <Dropdown
      align={align}
      entries={entries}
      trigger={
        <button type="button" className={className} aria-label={label}>
          {children}
        </button>
      }
    />
  );
}
