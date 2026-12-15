import { ArrowUpFromLine, ChevronDown, GitPullRequestArrow, type LucideIcon } from "lucide-react";
import { DropdownMenu, Switch } from "radix-ui";
import { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { flowOf, gated, isShipMode, SHIP, SHIP_MODES, type ShipMode, type ShipSettings, type ShipState } from "../shared/ship";
import { api } from "./api";
import { usePopupBounds } from "./popups";
import { updateState } from "./queries";
import { ShipDiagram } from "./ShipDiagram";
import type { DiagramPart } from "./shipLayout";
import { Keys } from "./ui/Keys";

/** Each mode's icon: Push's and Auto-push's a push, the others' a pull request. */
export const SHIP_ICON: Record<ShipMode, LucideIcon> = { push: ArrowUpFromLine, "auto-push": ArrowUpFromLine, pr: GitPullRequestArrow, "auto-pr": GitPullRequestArrow, "auto-merge": GitPullRequestArrow };

export const HEADING = "When the work’s done";

/** Keys typed in the card are its own (a switch's Space): the menu's typeahead gets none of them; Escape still shuts it, and 1 to 5 still pick. */
const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && !/^[1-5]$/.test(e.key) && e.stopPropagation();

/** A setting changed: kept at once, the page first. */
const change = (mode: ShipMode, key: keyof ShipSettings, on: boolean) =>
  void updateState(
    () => api.setShipSetting(mode, key, on),
    (state) => ({ ...state, ship: { ...state.ship, settings: { ...state.ship.settings, [mode]: { ...state.ship.settings[mode], [key]: on } } } }),
  );

/**
 * Beside the list, the mode pointed at (else the one picked): its diagram, and under it its switches, each with one part of
 * the diagram: Fix failures, the loop; Push anyway (Merge anyway), the last arrow's words, on the two that take their last
 * step themselves (its row kept, unseen, on the others, so nothing under it moves). A switch pointed at (or focused): its part
 * as a click would make it, faded, nothing else changing; clicked, it's so, as it is (till it's pointed at again).
 */
function ShipCard({ mode, settings }: { mode: ShipMode; settings: ShipSettings }) {
  const [pointed, setPointed] = useState<DiagramPart | null>(null);
  const verb = SHIP[mode].kind === "push" ? "Push" : "Merge";
  const row = (key: keyof ShipSettings, label: string, part: DiagramPart, shown = true) => (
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
        {row("fix", "Fix failures", "loop")}
        {row("anyway", `${verb} anyway`, "gate", gated(mode))}
      </div>
    </div>
  );
}

/** The mode picked: kept at once, the page first (every task's run of the one before gone with it). */
const pick = (mode: ShipMode) => void updateState(() => api.setShipMode(mode), (state) => ({ ...state, ship: { ...state.ship, mode, picked: true, runs: {} } }));

/**
 * The green button's arrow and its menu (docs/design.md, Ship button), opening upward: the modes under its heading, each its
 * icon, its name and what it does, its key at its right (1 to 5, Push's two, a line, then the pull request's three), the one
 * picked by its background; beside them, the card of the one pointed at. Picked (clicked or its key), it stays open.
 */
export function ShipMenu({ ship }: { ship: ShipState }) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState<ShipMode | null>(null);
  // The one pointed at last stays shown while the pointer crosses to its card; out of the menu, the one picked again.
  const leaving = useRef(0);
  useEffect(() => () => clearTimeout(leaving.current), []);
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
  return (
    <DropdownMenu.Root open={open} onOpenChange={(next) => (setOpen(next), next || setPointed(null))}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="ship-button-more" aria-label={HEADING}>
          <ChevronDown size={12} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="ship-menu" side="top" align="center" sideOffset={8} {...bounds} onKeyDown={keyed} onPointerEnter={() => clearTimeout(leaving.current)} onPointerLeave={() => (leaving.current = window.setTimeout(() => setPointed(null), 250))}>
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
          <ShipCard mode={shown} settings={ship.settings[shown]} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
