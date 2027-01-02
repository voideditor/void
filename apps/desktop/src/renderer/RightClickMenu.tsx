import clsx from "clsx";
import { ChevronDown, ChevronRight, Ellipsis } from "lucide-react";
import { ContextMenu, DropdownMenu } from "radix-ui";
import { cloneElement, createContext, useCallback, useContext, useImperativeHandle, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type PointerEvent, type ReactElement, type ReactNode, type Ref } from "react";
import { runOnceRead } from "./menuWait";
import { NearRows, NearView, runsOf, type Run } from "./near";
import { MENU_INSET, usePopupBounds, type Align } from "./popups";
import { isForText, leaveToText } from "./textMenu";
import { Tip, tipTook } from "./Tip";
import { useStableCallbacks } from "./queries";
import { Keys } from "./ui/Keys";

/**
 * `detail`: what it's on, at its right, faint (a commit's hash and when, a file's folder and lines); `id`, its own when
 * its label may not be (two commits of one subject) or changes while it's shown (a trigger's).
 * `key`: pressed while its menu's open (a submenu too), it's chosen. Never on an entry with a submenu, which has a › and no letter
 * (Mathew's call, Dec 31: "when a menu entry has › it shouldn't be allowed to have a letter too"; Group's G till then): → opens it, as
 * a pointer on it does. `keep`: chosen, the menu stays open, its entries changed in place. `checked`: the one picked, or on (its background says so, as in every menu: no check). `read`: what it
 * shows, read as it's reached (pointed at, or by the keyboard), so it's drawn whole as it's chosen. `heading`: the name of
 * the group under it (`.menu-label`, docs/design.md). `empty`: a group with nothing in it saying so (No pull requests), in
 * its first entry's place, as tall, its words where an entry's are, in --muted, but no entry: nothing to point at or pick
 * (Empty). `note`: words with an icon, in --muted, nothing to pick (a task's history's pushes), its `detail` at its right too.
 * `tag`: right after its label, faint (a pull request's number, after its title), its label cut short first; `brief`, at 140,
 * with its `detail` or without it yet (a row's history's pull requests, whose lines and age come once GitHub lists it). `wait`: what
 * it shows read first (a session's Delete…'s question), none once read: chosen before, its menu shuts with it (menuWait.ts).
 * `opens`, in place of `run`: chosen, what it opens takes the menu's own place, its entries gone, the menu open till it shuts (a
 * session's Schedule: its fields, never a submenu, Mathew's call, Dec 31: "no nested hierarchy in menu"); opened again, its entries.
 */
export type MenuEntry =
  | ({ label: string; key?: string; danger?: boolean; icon?: ReactNode; keep?: boolean; checked?: boolean; disabled?: boolean; detail?: ReactNode; tag?: ReactNode; brief?: true; id?: string; read?: () => void; wait?: () => Promise<unknown> | null } & ({ run: () => void; opens?: undefined } | { opens: ReactNode; run?: undefined }))
  | { label: string; submenu: MenuEntry[]; key?: never; icon?: ReactNode; id?: string }
  // Fields of its own in the menu (a trigger's schedule): what's typed or picked in it stays in it.
  | { panel: ReactNode; id: string }
  | { heading: string }
  | { note: string; icon: ReactNode; detail?: ReactNode; id?: string }
  | { empty: string }
  | "separator";

/** What an entry's told apart by in its menu, as it's drawn. */
const drawnAs = ({ id, label }: { id?: string; label: string }) => id ?? label;

/** An entry's key by its place in its menu (`i`, from 0): 1 to 9, none past 9 (Open in's editors, Group's groups). */
export const numbered = (i: number): { key?: string } => (i < 9 ? { key: String(i + 1) } : {});

type Kit = typeof ContextMenu | typeof DropdownMenu;

/** The menu a panel's in (a right-click menu's parts, or a ⋯ one's), so what's in the panel can be entries of it (PanelItem). */
const KitIn = createContext<Kit>(DropdownMenu);
export const usePanelKit = () => useContext(KitIn);

/**
 * A panel's entry's pointer moving over it or leaving it while a field of its menu has the keys (a branch half typed): they stay there,
 * as on a page. Radix's menu would put them on each entry the pointer crosses, and on the menu as it leaves one, ending what's typed;
 * the entry shows it's pointed at all the same (`.panel-item:hover`).
 */
export function keepTyping(event: PointerEvent<HTMLElement>): void {
  const on = document.activeElement;
  const typing = on instanceof HTMLElement && on.matches("input:not([type=checkbox], [type=radio]), textarea") && !!event.currentTarget.closest('[role="menu"]')?.contains(on);
  if (event.pointerType === "mouse" && typing) event.preventDefault();
}

/**
 * An entry of a panel's own, among its fields (a trigger's row, what adds one): a menu's entry as any other, lit as it's
 * pointed at, come to by ↑ and ↓ and what's typed, picked by a click or Enter (`onPick`), its menu staying open.
 */
export function PanelItem({ className, onPick, onPointerMove, onPointerLeave, ...props }: Omit<ComponentProps<typeof DropdownMenu.Item>, "onSelect"> & { onPick?: () => void }) {
  const kit = useContext(KitIn);
  return (
    <kit.Item
      {...props}
      className={clsx("menu-item panel-item", className)}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        keepTyping(event);
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        keepTyping(event);
      }}
      onSelect={(event) => {
        event.preventDefault();
        onPick?.();
      }}
    />
  );
}

/**
 * Where the pointer left a submenu's entry, heading for it (at the entry's right, or its left), and when; and the submenu's
 * near edge (`edge`), its top and its bottom: what it's heading for.
 */
export type Heading = { x: number; y: number; right: boolean; at: number; edge: number; top: number; bottom: number };
/** Where the pointer was over a menu's entries, and when. */
type Spot = { x: number; y: number; at: number };
/**
 * A menu's way to a submenu, while there is one; the pointer's last three spots over its entries (`trail`, which way it's
 * going); and a stop on the way, waiting to see whether the pointer moves on (`again`).
 */
type Way = { current: Heading | null; trail: Spot[]; again?: number };

/** How long the pointer may take getting to a submenu it's heading for, the entries it crosses on the way staying dark. */
const HEADING_MS = 300;
/**
 * How long the pointer may rest on the way before the entry it's over lights: it's stopped, not heading on (a hand's moves
 * come every 8 to 16ms; a busy page's later, so not much less).
 */
const STOP_MS = 150;
/** How far back its line of travel is read: enough to even out a hand's jitter, never a spot from before it rested. */
const TRAIL_MS = 80;

/**
 * Where the pointer's come from: the earliest of its last three spots in the last TRAIL_MS (no further back: a turn just
 * made, as onto an entry then across to its submenu, isn't read as part of the move), or with none, where it rested.
 */
const cameFrom = (trail: Spot[], now: number): Spot | undefined => trail.find((spot) => now - spot.at <= TRAIL_MS) ?? trail.at(-1);

/**
 * Whether the pointer, come from `from` to (x, y), is heading into the submenu, as Amazon's menus judge it: toward the
 * submenu's side, its line of travel meeting its near edge between its top and its bottom. Moving down the menu (or up),
 * it isn't, however near the submenu it passes.
 */
function heading(way: Heading, from: { x: number; y: number }, x: number, y: number): boolean {
  const across = (x - from.x) * (way.right ? 1 : -1);
  if (across <= 0) return false;
  const meets = y + ((y - from.y) / across) * Math.abs(way.edge - x);
  return meets >= way.top - 4 && meets <= way.bottom + 4;
}

/**
 * A pointer move over an entry (`moved`; else its leaving it, to where the next entry's first move will be), with the
 * pointer heading for the submenu it left an entry for (and soon): the entry stays dark (the submenu open), and should the
 * pointer stop there, it lights in a moment, as if it moved then (`again`: no move would come). Else the way's forgotten
 * and the entry lights at once.
 */
function onTheWay(level: Way, e: PointerEvent, moved = true): boolean {
  const way = level.current;
  const now = performance.now();
  const from = cameFrom(level.trail, now);
  window.clearTimeout(level.again);
  if (moved) level.trail = [...level.trail.slice(-2), { x: e.clientX, y: e.clientY, at: now }];
  if (!way) return false;
  if (from && now - way.at < HEADING_MS && heading(way, from, e.clientX, e.clientY)) {
    const { currentTarget: entry, clientX, clientY } = e;
    level.again = window.setTimeout(() => {
      level.current = null;
      if (entry instanceof Element && entry.matches(":hover")) entry.dispatchEvent(new window.PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", clientX, clientY }));
    }, STOP_MS);
    return true;
  }
  level.current = null;
  return false;
}

/** A move or exit across another entry on the way to a submenu leaves focus on the trigger. */
const steady = (level: Way, moved = true) => (e: PointerEvent) => {
  if (e.pointerType === "mouse" && onTheWay(level, e, moved)) e.preventDefault();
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
        // comes to rest on it (onTheWay).
        e.preventDefault();
        if (onTheWay(levelRef, e)) return;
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
      if (!open || !sub) return;
      const right = sub.left >= e.currentTarget.getBoundingClientRect().left;
      levelRef.current = { x: e.clientX, y: e.clientY, right, at: performance.now(), edge: right ? sub.left : sub.right, top: sub.top, bottom: sub.bottom };
    },
  };
  return { open, onOpenChange: change, trigger, content };
}

/**
 * A menu's entry with entries of its own: its row, and beside it its submenu, open the moment it's pointed at, or by →. Its chevron
 * right after its words (ui.css .menu-sub-chevron), and never a key's letter (MenuEntry's `key`).
 */
function SubEntry({ entry, kit, level, render }: { entry: Extract<MenuEntry, { submenu: MenuEntry[] }>; kit: Kit; level: Way; render: (level: Way) => (entry: MenuEntry, i: number) => ReactNode }) {
  const bounds = usePopupBounds();
  const [own] = useState<Way>(() => ({ current: null, trail: [] }));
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
 * Past this many entries (a turn's files), a menu draws those near its view, some at a time (near.tsx): hundreds at once would
 * hold the page as it opens. It's as wide as a menu gets (`.long-menu`), so it never changes as they come.
 */
const LONG = 60;
/** An entry's height (--control-sm). */
const ENTRY = 24;

/** A long menu's `i`th entry brought in view, drawn; and which of them the focus is on (-1: none). */
interface Reach {
  to: (i: number) => void;
  from: () => number;
}

function LongItems({ entries, item, reach }: { entries: MenuEntry[]; item: (entry: MenuEntry, i: number) => ReactNode; reach: Ref<Reach> }) {
  const [near] = useState(() => new NearView());
  const runs = useMemo(() => runsOf(entries), [entries]);
  useImperativeHandle(reach, () => ({
    to: (i) => {
      const run = runs.find((run) => i < run.first + run.items.length);
      // Drawn already, the menu's own keys bring it in sight: the one it's on could go out of it.
      if (run && !near.has(run)) near.goTo(run);
    },
    from: () => {
      const { activeElement: on } = document;
      const id = near.holding(on);
      const run = runs.find((r: Run<MenuEntry>) => r === id);
      return run && on?.parentElement ? run.first + [...on.parentElement.children].indexOf(on) : -1;
    },
  }), [near, runs]);
  return <NearRows view={near} runs={runs} height={ENTRY}>{item}</NearRows>;
}

/**
 * A key pressed in a long menu that goes to an entry not drawn: its end's or its start's (End, Home…), or the next one that
 * starts with what's typed. Drawn, Radix's own keys find it, as in any menu.
 */
function useReach(entries: MenuEntry[]) {
  const reach = useRef<Reach>(null);
  const typed = useRef({ text: "", at: 0 });
  const onKey = ({ key, timeStamp }: KeyboardEvent<HTMLElement>) => {
    const { current } = reach;
    if (!current) return;
    const from = current.from();
    if (key === "Home" || key === "PageUp" || (key === "ArrowDown" && from < 0)) return current.to(0);
    if (key === "End" || key === "PageDown" || (key === "ArrowUp" && from < 0)) return current.to(entries.length - 1);
    if (key.length !== 1) return;
    const text = (timeStamp - typed.current.at < 1000 ? typed.current.text : "") + key.toLowerCase();
    typed.current = { text, at: timeStamp };
    const starts = (entry: MenuEntry | undefined) => typeof entry === "object" && "label" in entry && entry.label.toLowerCase().startsWith(text);
    // From the entry after the one it's on (typed on, that one too), round the end.
    const first = Math.max(from, 0) + (text.length === 1 && from >= 0 ? 1 : 0);
    const next = entries.findIndex((_, i) => starts(entries[(first + i) % entries.length]));
    if (next >= 0) current.to((first + next) % entries.length);
  };
  return { reach, onKey };
}

/** The submenu open from `entry`, a submenu's entry, while it's open. */
const openFrom = (entry: Element | null) => (entry?.getAttribute("aria-expanded") === "true" ? document.getElementById(entry.getAttribute("aria-controls") ?? "") : null);

/**
 * An entry's key chooses it, as a click would, in the menu it's pressed in: this one, or a submenu (shown elsewhere, its
 * keys come here). A submenu open from the entry the focus is on (opened by the pointer: the focus stays on its entry)
 * takes them first, as it's the one shown.
 */
function chooseByKey(event: KeyboardEvent<HTMLElement>): void {
  const at = event.target instanceof Element ? event.target : null;
  const keyed = `[data-key="${CSS.escape(event.key.toLowerCase())}"]`;
  const found = openFrom(at)?.querySelector<HTMLElement>(keyed) ?? at?.closest('[role="menu"]')?.querySelector<HTMLElement>(keyed);
  if (!found) return;
  event.preventDefault();
  // A submenu's entry: clicked, its submenu opens, the focus in it (Radix's, as the keys are used); open already (the
  // pointer opened it), the focus put in it, as → does.
  const sub = openFrom(found);
  if (sub) sub.focus();
  else found.click();
}

/**
 * Escape with a tooltip showing in a menu shuts the tooltip alone (Radix gives the key to what's in front, and no more): said
 * again once the tooltip's gone (two frames: it's left Radix's count of what's in front by then), it shuts the menu, as it would
 * with none showing (docs/design.md, Menu). A menu's content's `onKeyDown`.
 */
export function escapeAgain(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Escape" || !tipTook(event.nativeEvent)) return;
  const menu = event.currentTarget;
  requestAnimationFrame(() => requestAnimationFrame(() => menu.isConnected && document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))));
}

/** An entry to choose: one that runs, or one that opens what it has in its menu's place. */
type PlainEntry = Exclude<MenuEntry, "separator" | { submenu: MenuEntry[] } | { panel: ReactNode } | { heading: string } | { note: string } | { empty: string }>;

/** A plain entry, `chose` as it's chosen: its icon, its words, what it's on (`detail`) and its key. */
function PlainItem({ kit, level, entry, chose }: { kit: Kit; level: Way; entry: PlainEntry; chose: (entry: PlainEntry, event: Event) => void }) {
  return (
    <kit.Item
      onPointerMove={steady(level)}
      onPointerLeave={steady(level, false)}
      className={clsx("menu-item", entry.danger && "danger")}
      disabled={entry.disabled}
      data-key={entry.key}
      data-checked={entry.checked || undefined}
      aria-keyshortcuts={entry.key?.toUpperCase()}
      onPointerEnter={entry.read}
      onFocus={entry.read}
      onSelect={(event) => chose(entry, event)}
    >
      {entry.icon}
      <span className={clsx("label", entry.brief && "brief")}>{entry.label}</span>
      {entry.tag !== undefined && <span className="menu-tag">{entry.tag}</span>}
      {entry.detail !== undefined && <span className="menu-value">{entry.detail}</span>}
      {entry.key && <Keys keys={entry.key.toUpperCase()} className="menu-key" hidden />}
    </kit.Item>
  );
}

/**
 * A menu's entries and its content's props, for a right-click menu and a ⋯ one alike (Radix's parts are the same). Once an
 * entry's chosen, the focus stays where it put it (a rename's input, say), not on what opened the menu; a picker's
 * (`back`) goes back to it, as a select's does. One that `opens` puts what it opens in the entries' place (`opened`) till its
 * menu shuts (`reset`).
 */
export function useMenu(entries: MenuEntry[], kit: Kit, back = false) {
  const chosen = useRef(false);
  const [top] = useState<Way>(() => ({ current: null, trail: [] }));
  const [opened, setOpened] = useState<string | null>(null);
  const long = entries.length > LONG;
  const { reach, onKey } = useReach(entries);
  const chose = (entry: PlainEntry, event: Event) => {
    const reading = entry.wait?.() ?? null;
    if (entry.keep || entry.opens !== undefined || reading) event.preventDefault();
    else chosen.current = true;
    if (entry.opens !== undefined) setOpened(drawnAs(entry));
    if (reading) runOnceRead(event.target, reading, chosen, () => entry.run?.());
    else entry.run?.();
  };
  // Each menu's entries, with its own way to a submenu (`level`): a submenu's entries, its own.
  const render = (level: Way) => {
    const item = (entry: MenuEntry, i: number): ReactNode => {
      if (entry === "separator") return <kit.Separator key={i} className="menu-separator" />;
      if ("panel" in entry) {
        return (
          <div key={entry.id}>
            <KitIn.Provider value={kit}>{entry.panel}</KitIn.Provider>
          </div>
        );
      }
      if ("heading" in entry) return <kit.Label key={`heading:${entry.heading}`} className="menu-label">{entry.heading}</kit.Label>;
      if ("note" in entry) {
        return (
          <kit.Item key={entry.id ?? `note:${entry.note}`} className="menu-item menu-note" disabled>
            {entry.icon}
            <span className="label">{entry.note}</span>
            {entry.detail !== undefined && <span className="menu-value">{entry.detail}</span>}
          </kit.Item>
        );
      }
      if ("empty" in entry) {
        return (
          <div key={`empty:${entry.empty}`} className="menu-item empty">
            <span className="label">{entry.empty}</span>
          </div>
        );
      }
      if ("submenu" in entry) return <SubEntry key={drawnAs(entry)} entry={entry} kit={kit} level={level} render={render} />;
      return <PlainItem key={drawnAs(entry)} kit={kit} level={level} entry={entry} chose={chose} />;
    };
    return item;
  };
  // Where it stays is read by its content as it opens (ContextContent, DropdownContent).
  const content = {
    className: clsx("menu", long && "long-menu"),
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      escapeAgain(event);
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.length === 1) chooseByKey(event);
    },
    // Before the entry the focus is on takes it (Radix's, going by the entries there are then).
    onKeyDownCapture(event: KeyboardEvent<HTMLElement>) {
      if (long && !event.metaKey && !event.ctrlKey && !event.altKey) onKey(event);
    },
    onCloseAutoFocus(event: Event) {
      if (!chosen.current) return;
      chosen.current = false;
      if (!back) event.preventDefault();
    },
  };
  const shown = opened === null ? undefined : entries.find((e): e is PlainEntry => typeof e === "object" && "opens" in e && e.opens !== undefined && drawnAs(e) === opened);
  const items = long ? <LongItems entries={entries} item={render(top)} reach={reach} /> : entries.map(render(top));
  return { items: shown ? <KitIn.Provider value={kit}>{shown.opens}</KitIn.Provider> : items, content, opened: !!shown, reset: () => setOpened(null) };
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

/**
 * `children`'s right-click menu; in a field in it, or on words selected in it, text's own opens instead (textMenu.ts), and in
 * what `leave` names (a selector: a part of it with menus of its own, or none) what's there has it. Only on what's in it on the
 * page: a menu opened from it, drawn over the page (a portal), isn't, though React hands its right-clicks on to it.
 */
export function RightClickMenu({ entries, disabled, onOpenChange, returnFocus, leave, children }: { entries: MenuEntry[]; disabled?: boolean; onOpenChange?: (open: boolean) => void; returnFocus?: boolean; leave?: string; children: ReactNode }) {
  const menu = useMenu(entries, ContextMenu, returnFocus);
  return (
    <ContextMenu.Root
      onOpenChange={(open) => {
        if (!open) menu.reset();
        onOpenChange?.(open);
      }}
    >
      <ContextMenu.Trigger asChild disabled={disabled} onContextMenu={(event) => !disabled && (isForText(event) || !(event.target instanceof Element && event.currentTarget.contains(event.target)) || (!!leave && event.target.closest(leave) !== null)) && leaveToText(event)}>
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
 * Right-clicking one opens the innermost's; anywhere else, or on words selected, text's own, if it has one there
 * (textMenu.ts).
 */
export function RightClickMenus({ children }: { children: ReactElement }) {
  const [menus] = useState(() => new WeakMap<Element, () => MenuEntry[]>());
  const [entries, setEntries] = useState<MenuEntry[]>([]);
  const menu = useMenu(entries, ContextMenu);
  return (
    <Shared.Provider value={menus}>
      <ContextMenu.Root onOpenChange={(open) => !open && menu.reset()}>
        <ContextMenu.Trigger
          asChild
          onContextMenu={(event) => {
            for (let el = event.target instanceof Element ? event.target : null; el && el !== event.currentTarget; el = el.parentElement) {
              const of = menus.get(el);
              if (of && !isForText(event)) return setEntries(of());
            }
            leaveToText(event);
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

/** A menu's entries; or, for a great many, what makes them, once it's open. */
export type Entries = MenuEntry[] | (() => MenuEntry[]);
const NONE: MenuEntry[] = [];

/**
 * A menu from `trigger`, or opened from elsewhere (`open`), lined up with its `align` edge. `picker`: a pill's list, as
 * Picker's is (6 under it, at least as wide, the focus back on it once one's picked).
 */
export function Dropdown({ entries, open, onOpenChange, trigger, align, picker = false, disabled = false, tip }: { entries: Entries; disabled?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; trigger: ReactElement; align: Align; picker?: boolean; tip?: ReactNode }) {
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const made = shown && typeof entries === "function" ? entries() : NONE;
  const menu = useMenu(typeof entries === "function" ? made : entries, DropdownMenu, picker);
  const change = (next: boolean) => {
    setOwn(next);
    if (!next) menu.reset();
    onOpenChange?.(next);
  };
  // Its tooltip (`tip`), over its trigger, as an icon button's is.
  const button = <DropdownMenu.Trigger asChild disabled={disabled}>{trigger}</DropdownMenu.Trigger>;
  return (
    <DropdownMenu.Root open={shown} onOpenChange={change}>
      {tip ? <Tip label={tip}>{button}</Tip> : button}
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
export function PillMenu({ label, icon, text, entries, open, onOpenChange, align = "start", disabled = false }: { label: string; icon: ReactNode; text: string; entries: Entries; disabled?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; align?: Align }) {
  return (
    <Dropdown
      picker
      disabled={disabled}
      align={align}
      entries={entries}
      {...(open !== undefined && { open })}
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
