import { ArrowUp, Check, ChevronDown, GitPullRequestArrow, Minus, Plus, type LucideIcon } from "lucide-react";
import { Collapsible, DropdownMenu, Switch } from "radix-ui";
import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { flowOf, gated, isShipMode, LOOPS, SHIP, SHIP_MODES, type ShipMode, type ShipSettings, type ShipState } from "../shared/ship";
import { api } from "./api";
import { usePopupBounds } from "./popups";
import { updateState } from "./queries";
import { ShipDiagram } from "./ShipDiagram";
import type { DiagramPart } from "./shipLayout";
import { Keys } from "./ui/Keys";

/** Each mode's icon: Push's and Auto-push's a push, the others' a pull request. */
export const SHIP_ICON: Record<ShipMode, LucideIcon> = { push: ArrowUp, "auto-push": ArrowUp, pr: GitPullRequestArrow, "auto-pr": GitPullRequestArrow, "auto-merge": GitPullRequestArrow };

/** Keys typed in the card are its own (a switch's Space): the menu's typeahead gets none of them; Escape still shuts it, and 1 to 5 still pick. */
const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && !/^[1-5]$/.test(e.key) && e.stopPropagation();

/** A setting changed: kept at once, the page first. */
const change = (mode: ShipMode, key: keyof ShipSettings, value: boolean | number) =>
  void updateState(
    () => api.setShipSetting(mode, key, value),
    (state) => ({ ...state, ship: { ...state.ship, settings: { ...state.ship.settings, [mode]: { ...state.ship.settings[mode], [key]: value } } } }),
  );

/** Max loops, under Fix failures: how many times at most what fails is fixed, one less or one more at a time (1 to LOOPS.most). */
function Loops({ mode, settings, shown }: { mode: ShipMode; settings: ShipSettings; shown: boolean }) {
  const { loops, fix } = settings;
  // − and + say what they do: no tooltips.
  const step = (by: number, label: string, Icon: typeof Minus, can: boolean) => (
    <button type="button" className="icon-button small" aria-label={label} disabled={!shown || !fix || !can} onClick={() => change(mode, "loops", loops + by)}>
      <Icon size={12} />
    </button>
  );
  return (
    <div className="ship-setting ship-loops" data-shown={shown || undefined} data-off={!fix || undefined}>
      <span className="label">Max loops</span>
      <span className="ship-loops-stepper">
        {step(-1, "Fewer loops", Minus, loops > 1)}
        <span className="ship-loops-value">{loops}</span>
        {step(1, "More loops", Plus, loops < LOOPS.most)}
      </span>
    </div>
  );
}

/**
 * Beside the list, the mode pointed at (else the one picked): its diagram, and under it, on the modes that go by themselves,
 * Settings under it, which opens (and shuts) their switches under it at once, nothing over them moving: Fix
 * failures (the loop), Max loops under it, and Push anyway (Merge anyway: the last arrow's words) on the two that take their
 * last step themselves; a mode you click does nothing by itself, so it has none (Settings there all the same, off). A row a
 * mode can never use isn't shown, its room kept, so nothing moves. Open or shut, it stays so for every mode. A
 * switch pointed at (or focused): its one part of the diagram as a click would make it, faded, nothing else changing;
 * clicked, it's so, as it is (till it's pointed at again).
 */
function ShipCard({ mode, settings, more, onMore }: { mode: ShipMode; settings: ShipSettings; more: boolean; onMore: (open: boolean) => void }) {
  const [pointed, setPointed] = useState<DiagramPart | null>(null);
  const { auto, kind } = SHIP[mode];
  const row = (key: "fix" | "anyway", label: string, part: DiagramPart, shown: boolean) => (
    <label className="ship-setting" data-shown={shown || undefined} onPointerEnter={() => shown && setPointed(part)} onPointerLeave={() => setPointed(null)}>
      <span className="label">{label}</span>
      <Switch.Root
        className="switch"
        checked={settings[key]}
        disabled={!shown}
        onCheckedChange={(on) => (change(mode, key, on), setPointed(null))}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setPointed(part)}
        onBlur={() => setPointed(null)}
      >
        <Switch.Thumb className="switch-thumb" />
      </Switch.Root>
    </label>
  );
  return (
    <div className="menu ship-card" onKeyDown={ownKeys}>
      <div className="ship-head">
        <ShipDiagram flow={flowOf(mode, settings)} pointed={pointed} />
      </div>
      <Collapsible.Root className="ship-more" open={more} onOpenChange={onMore} disabled={!auto}>
        <Collapsible.Trigger className="ship-more-toggle">
          <span className="label">Settings</span>
          <ChevronDown size={14} aria-hidden />
        </Collapsible.Trigger>
        <Collapsible.Content className="ship-settings">
          {row("fix", "Fix failures", "loop", auto)}
          <Loops mode={mode} settings={settings} shown={auto} />
          {row("anyway", `${kind === "push" ? "Push" : "Merge"} anyway`, "gate", gated(mode))}
        </Collapsible.Content>
      </Collapsible.Root>
    </div>
  );
}

/** The mode picked: kept at once, the page first (every task's run of the one before gone with it). */
const pick = (mode: ShipMode) => void updateState(() => api.setShipMode(mode), (state) => ({ ...state, ship: { ...state.ship, mode, picked: true, runs: {} } }));

/** Between the menu and the button: the menu over it, its left edge the arrow's (moved left only as far as it must, to fit). */
const GAP = 6;

/**
 * Settings shut, the menu's height (and its list's) kept; open, how far it reaches down past where it sat: as much as it
 * grew, so its top, its list and the diagram stay where they are.
 */
function useDrop(more: boolean) {
  const content = useRef<HTMLDivElement>(null);
  const shut = useRef(0);
  const [drop, setDrop] = useState(0);
  // Settings about to open: the menu's height as it is, and its list's and its diagram's room (kept as they are, Settings open).
  const mark = () => {
    const menu = content.current;
    if (!menu) return;
    shut.current = menu.offsetHeight;
    menu.style.setProperty("--ship-list", `${menu.querySelector<HTMLElement>(".ship-list")?.offsetHeight ?? 0}px`);
    menu.style.setProperty("--ship-head", `${menu.querySelector<HTMLElement>(".ship-head")?.offsetHeight ?? 0}px`);
  };
  useLayoutEffect(() => {
    const height = content.current?.offsetHeight ?? 0;
    setDrop(more ? Math.max(0, height - shut.current) : 0);
  }, [more]);
  return { content, drop, mark };
}

/**
 * The button grown or shrunk to its words while its menu's open (another mode picked): how far its arrow moved since the menu
 * opened, so the menu stays where it opened.
 */
function useStill(open: boolean, ship: ShipState) {
  const arrow = useRef<HTMLButtonElement>(null);
  const at = useRef<number | null>(null);
  const [moved, setMoved] = useState(0);
  useLayoutEffect(() => {
    const left = arrow.current?.getBoundingClientRect().left ?? 0;
    if (!open) {
      at.current = null;
      return;
    }
    at.current ??= left;
    setMoved(left - at.current);
  }, [open, ship]);
  return { arrow, moved: open ? moved : 0 };
}

/** Opened (its arrow clicked): its dot gone, for good. */
const opened = () => void updateState(() => api.shipMenuOpened(), (state) => ({ ...state, ship: { ...state.ship, opened: true } }));

/**
 * The green button's arrow and its menu (docs/design.md, Ship button), over the button, its left edge the arrow's: the modes,
 * each its icon, its name and what it does, its key at its right (1 to 5, Push's two, a line, then the pull request's
 * three), the one picked by its background; beside them, the card of the one pointed at. Picked (clicked or its key), it
 * shuts. Till it's first opened, a dot at the arrow's top right.
 */
export function ShipMenu({ ship }: { ship: ShipState }) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState<ShipMode | null>(null);
  // Settings open or shut: the same for every mode, till it's clicked again (shut each time the menu opens).
  const [more, setMore] = useState(false);
  const { content, drop, mark } = useDrop(more);
  const { arrow, moved } = useStill(open, ship);
  // The one pointed at last stays shown while the pointer crosses to its card; out of the menu, the one picked again, at once.
  const shown = pointed ?? ship.mode;
  const toggle = (next: boolean) => {
    if (next && !ship.opened) opened();
    setOpen(next);
    if (next) return;
    setPointed(null);
    setMore(false);
  };
  // 1 to 5: that mode picked, and the menu shut, as a click on it does.
  const keyed = (e: KeyboardEvent) => {
    const mode = /^[1-5]$/.test(e.key) ? SHIP_MODES[Number(e.key) - 1] : undefined;
    if (!mode) return;
    e.preventDefault();
    pick(mode);
    toggle(false);
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={toggle}>
      <DropdownMenu.Trigger asChild>
        <button ref={arrow} type="button" className="ship-button-more" aria-label="Options">
          <ChevronDown size={14} strokeWidth={2.5} />
          {!ship.opened && <span className="ship-dot" aria-hidden />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          ref={content}
          className="ship-menu"
          side="top"
          align="start"
          sideOffset={GAP - drop}
          alignOffset={-moved}
          data-more={more || undefined}
          {...bounds}
          onKeyDown={keyed}
          onPointerLeave={() => setPointed(null)}
        >
          <ShipModes ship={ship} shown={shown} point={setPointed} />
          <ShipCard mode={shown} settings={ship.settings[shown]} more={more} onMore={(next) => (next && mark(), setMore(next))} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** The menu's list: the five modes, the one picked checked; pointed at or focused, its card shows. */
function ShipModes({ ship, shown, point }: { ship: ShipState; shown: ShipMode; point: (mode: ShipMode) => void }) {
  return (
    <div className="menu ship-list">
      <DropdownMenu.RadioGroup value={ship.mode} onValueChange={(value) => isShipMode(value) && pick(value)}>
        {SHIP_MODES.map((mode, i) => {
          const Icon = SHIP_ICON[mode];
          return (
            <Fragment key={mode}>
              {i === 2 && <DropdownMenu.Separator className="menu-separator" />}
              <DropdownMenu.RadioItem value={mode} className="menu-item menu-choice" data-shown={mode === shown || undefined} onPointerEnter={() => point(mode)} onFocus={() => point(mode)}>
                <Icon size={14} className="menu-choice-icon" />
                <span className="menu-choice-words">
                  <span className="label">{SHIP[mode].name}</span>
                  <span className="menu-description">{SHIP[mode].description}</span>
                </span>
                {mode === ship.mode ? <Check size={14} className="menu-key ship-check" aria-hidden /> : <Keys keys={String(i + 1)} className="menu-key" />}
              </DropdownMenu.RadioItem>
            </Fragment>
          );
        })}
      </DropdownMenu.RadioGroup>
    </div>
  );
}
