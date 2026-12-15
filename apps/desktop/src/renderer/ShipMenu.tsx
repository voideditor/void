import { ArrowUpFromLine, ChevronDown, GitPullRequestArrow, Minus, Plus, type LucideIcon } from "lucide-react";
import { DropdownMenu, Switch } from "radix-ui";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { flowOf, gated, isShipMode, LOOPS, SHIP, SHIP_MODES, type ShipMode, type ShipSettings, type ShipState } from "../shared/ship";
import { api } from "./api";
import { usePopupBounds } from "./popups";
import { updateState } from "./queries";
import { ShipDiagram } from "./ShipDiagram";
import type { DiagramPart } from "./shipLayout";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";

/** Each mode's icon: Push's and Auto-push's a push, the others' a pull request. */
export const SHIP_ICON: Record<ShipMode, LucideIcon> = { push: ArrowUpFromLine, "auto-push": ArrowUpFromLine, pr: GitPullRequestArrow, "auto-pr": GitPullRequestArrow, "auto-merge": GitPullRequestArrow };

export const HEADING = "When the work’s done";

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
  const step = (by: number, label: string, Icon: typeof Minus, can: boolean) => (
    <Tip label={label}>
      <button type="button" className="icon-button small" aria-label={label} disabled={!shown || !fix || !can} onClick={() => change(mode, "loops", loops + by)}>
        <Icon size={12} />
      </button>
    </Tip>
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
 * its settings: Fix failures (the loop), Max loops under it, and Push anyway (Merge anyway: the last arrow's words) on the two
 * that take their last step themselves; a mode you click does nothing by itself, so it has none (their rows kept, unseen, so
 * nothing moves). A switch pointed at (or focused): its one part of the diagram as a click would make it, faded, nothing else
 * changing; clicked, it's so, as it is (till it's pointed at again).
 */
function ShipCard({ mode, settings }: { mode: ShipMode; settings: ShipSettings }) {
  const [pointed, setPointed] = useState<DiagramPart | null>(null);
  const { auto, kind } = SHIP[mode];
  const row = (key: "fix" | "anyway", label: string, part: DiagramPart, shown: boolean) => (
    <label className="ship-setting" data-shown={shown || undefined} onPointerEnter={() => setPointed(part)} onPointerLeave={() => setPointed(null)}>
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
      <ShipDiagram flow={flowOf(mode, settings)} pointed={pointed} />
      <div className="ship-settings">
        {row("fix", "Fix failures", "loop", auto)}
        <Loops mode={mode} settings={settings} shown={auto} />
        {row("anyway", `${kind === "push" ? "Push" : "Merge"} anyway`, "gate", gated(mode))}
      </div>
    </div>
  );
}

/** The mode picked: kept at once, the page first (every task's run of the one before gone with it). */
const pick = (mode: ShipMode) => void updateState(() => api.setShipMode(mode), (state) => ({ ...state, ship: { ...state.ship, mode, picked: true, runs: {} } }));

/** Between the menu and the button. */
const GAP = 6;
/** The menu's width till it's been measured (the list and the card beside it). */
const FIRST_WIDTH = 560;

type Place = { side: "right" | "left" | "top"; sideOffset: number };

/**
 * Where the menu opens (docs/design.md, Ship button), its bottom the button's: just right of the arrow; no room there, just
 * left of the whole button; no room either side, over it, at its right.
 */
function placeOf(arrow: HTMLElement | null, width: number, boundary: Element | undefined, edge: number): Place {
  if (!arrow) return { side: "right", sideOffset: GAP };
  const box = (boundary ?? document.documentElement).getBoundingClientRect();
  const at = arrow.getBoundingClientRect();
  const button = arrow.parentElement?.getBoundingClientRect() ?? at;
  if (box.right - at.right - GAP - edge >= width) return { side: "right", sideOffset: GAP };
  if (button.left - box.left - GAP - edge >= width) return { side: "left", sideOffset: at.left - button.left + GAP };
  return { side: "top", sideOffset: GAP };
}

/** Opened (its arrow clicked): its dot gone, for good. */
const opened = () => void updateState(() => api.shipMenuOpened(), (state) => ({ ...state, ship: { ...state.ship, opened: true } }));

/**
 * The green button's arrow and its menu (docs/design.md, Ship button), beside the button, its bottom the button's: the modes
 * under its heading, each its icon, its name and what it does, its key at its right (1 to 5, Push's two, a line, then the
 * pull request's three), the one picked by its background; beside them, the card of the one pointed at. Picked (clicked or
 * its key), it stays open. Till it's first opened, a dot at the arrow's top right.
 */
export function ShipMenu({ ship }: { ship: ShipState }) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState<ShipMode | null>(null);
  const arrow = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const width = useRef(FIRST_WIDTH);
  const [place, setPlace] = useState<Place>({ side: "right", sideOffset: GAP });
  // The one pointed at last stays shown while the pointer crosses to its card; out of the menu, the one picked again.
  const leaving = useRef(0);
  useEffect(() => () => clearTimeout(leaving.current), []);
  // Drawn, its width's known: placed again if it doesn't fit where its first guess put it.
  useLayoutEffect(() => {
    if (!open || !content.current) return;
    width.current = content.current.offsetWidth;
    const next = placeOf(arrow.current, width.current, bounds.collisionBoundary, bounds.collisionPadding);
    if (next.side !== place.side || next.sideOffset !== place.sideOffset) setPlace(next);
  }, [open, place, bounds.collisionBoundary, bounds.collisionPadding]);
  const shown = pointed ?? ship.mode;
  const point = (mode: ShipMode) => {
    clearTimeout(leaving.current);
    setPointed(mode);
  };
  const keyed = (e: KeyboardEvent) => {
    const mode = /^[1-5]$/.test(e.key) ? SHIP_MODES[Number(e.key) - 1] : undefined;
    if (!mode) return;
    e.preventDefault();
    pick(mode);
    point(mode);
  };
  const toggle = (next: boolean) => {
    if (next) setPlace(placeOf(arrow.current, width.current, bounds.collisionBoundary, bounds.collisionPadding));
    if (next && !ship.opened) opened();
    setOpen(next);
    if (!next) setPointed(null);
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={toggle}>
      <DropdownMenu.Trigger asChild>
        <button ref={arrow} type="button" className="ship-button-more" aria-label={HEADING}>
          <ChevronDown size={14} strokeWidth={2.5} />
          {!ship.opened && <span className="ship-dot" aria-hidden />}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          ref={content}
          className="ship-menu"
          side={place.side}
          align="end"
          sideOffset={place.sideOffset}
          {...bounds}
          onKeyDown={keyed}
          onPointerEnter={() => clearTimeout(leaving.current)}
          onPointerLeave={() => (leaving.current = window.setTimeout(() => setPointed(null), 250))}
        >
          <ShipModes ship={ship} point={point} />
          <ShipCard mode={shown} settings={ship.settings[shown]} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** The menu's list: its heading, then the five modes, the one picked checked; pointed at or focused, its card shows. */
function ShipModes({ ship, point }: { ship: ShipState; point: (mode: ShipMode) => void }) {
  return (
    <div className="menu ship-list">
      <DropdownMenu.Label className="menu-label">{HEADING}</DropdownMenu.Label>
      <DropdownMenu.RadioGroup value={ship.mode} onValueChange={(value) => isShipMode(value) && pick(value)}>
        {SHIP_MODES.map((mode, i) => {
          const Icon = SHIP_ICON[mode];
          return (
            <Fragment key={mode}>
              {i === 2 && <DropdownMenu.Separator className="menu-separator" />}
              <DropdownMenu.RadioItem value={mode} className="menu-item menu-choice" onSelect={(e) => e.preventDefault()} onPointerEnter={() => point(mode)} onFocus={() => point(mode)}>
                <Icon size={14} className="menu-choice-icon" />
                <span className="menu-choice-words">
                  <span className="label">{SHIP[mode].name}</span>
                  <span className="menu-description">{SHIP[mode].description}</span>
                </span>
                <Keys keys={String(i + 1)} className="menu-key" />
              </DropdownMenu.RadioItem>
            </Fragment>
          );
        })}
      </DropdownMenu.RadioGroup>
    </div>
  );
}
