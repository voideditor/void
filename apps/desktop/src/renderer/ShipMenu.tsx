import { ArrowUp, Check, ChevronDown, GitPullRequestArrow, Minus, Plus, RotateCcw, Settings, type LucideIcon } from "lucide-react";
import { Collapsible, DropdownMenu, Switch } from "radix-ui";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { firstSettings, flowOf, gated, isShipMode, LOOPS, mateIn, SHIP, SHIP_KINDS, type ShipKind, type ShipMode, type ShipSettings, type ShipState } from "../shared/ship";
import { api } from "./api";
import { usePopupBounds } from "./popups";
import { updateState } from "./queries";
import { ShipDiagram } from "./ShipDiagram";
import { modePicked } from "./shipView";
import { Tip } from "./Tip";
import { Keys } from "./ui/Keys";
import { Segmented, type Segment } from "./ui/Segmented";

/** Each mode's icon: a push for Push's three, a pull request for the others. */
export const SHIP_ICON: Record<ShipMode, LucideIcon> = {
  push: ArrowUp,
  "auto-review": ArrowUp,
  "auto-push": ArrowUp,
  pr: GitPullRequestArrow,
  "auto-pr": GitPullRequestArrow,
  "auto-merge": GitPullRequestArrow,
};

/** Its list's toggle: which kind's three it shows, each its icon and its name. */
const KINDS: Segment<ShipKind>[] = [
  { value: "push", label: "Push", icon: <ArrowUp size={14} /> },
  { value: "pr", label: "Pull Request", icon: <GitPullRequestArrow size={14} /> },
];

/**
 * A row's words, its mode's name and what it does; and its mate's (the other kind's mode at its place) unseen in the same
 * place, so the row's as big whichever kind's shown: switching kinds moves nothing.
 */
function Face({ mode, mate = false }: { mode: ShipMode; mate?: boolean }) {
  return (
    <span className="ship-face" data-mate={mate || undefined} aria-hidden={mate || undefined}>
      <span className="label">{SHIP[mode].name}</span>
      <span className="menu-description">{SHIP[mode].description}</span>
    </span>
  );
}

/** Keys typed in the card are its own (a switch's Space): the menu's typeahead gets none of them; Escape still shuts it, and 1 to 3 still pick. */
const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && !/^[1-3]$/.test(e.key) && e.stopPropagation();

/** A setting changed: kept at once, the page first. */
const change = (mode: ShipMode, key: keyof ShipSettings, value: boolean | number) =>
  void updateState(
    () => api.setShipSetting(mode, key, value),
    (state) => ({ ...state, ship: { ...state.ship, settings: { ...state.ship.settings, [mode]: { ...state.ship.settings[mode], [key]: value } } } }),
  );

/**
 * A row's reset (docs/design.md, Ship button): there only while its setting isn't as it first was, an icon button as every
 * small one is (RotateCcw, its tooltip saying what it does), before the row's own control, so nothing moves as it comes and
 * goes; clicked, the setting's as it first was. Its click is its own (not the row's label's).
 */
function Reset({ mode, settings, setting }: { mode: ShipMode; settings: ShipSettings; setting: keyof ShipSettings }) {
  const first = firstSettings(mode)[setting];
  if (settings[setting] === first) return null;
  return (
    <Tip label="Reset to default">
      <button
        type="button"
        className="icon-button small ship-reset"
        aria-label="Reset to default"
        onClick={(e) => {
          e.preventDefault();
          change(mode, setting, first);
        }}
      >
        <RotateCcw size={12} />
      </button>
    </Tip>
  );
}

/**
 * Max loops, the last row, there only while Fix failures is on (the loop it counts): how many times at most what fails is
 * fixed, one less or one more at a time (1 to LOOPS.most), kept while it's away; never off: at either end, a click leaves it there.
 */
function Loops({ mode, settings, shown }: { mode: ShipMode; settings: ShipSettings; shown: boolean }) {
  const { loops } = settings;
  const to = (by: number) => Math.min(LOOPS.most, Math.max(1, loops + by));
  // − and + say what they do: no tooltips.
  const step = (by: number, label: string, Icon: typeof Minus) => (
    <button type="button" className="icon-button small" aria-label={label} disabled={!shown} onClick={() => to(by) !== loops && change(mode, "loops", to(by))}>
      <Icon size={12} />
    </button>
  );
  return (
    <div className="ship-setting ship-loops" data-shown={shown || undefined}>
      <span className="label">Max loops</span>
      <span className="ship-setting-end">
        {shown && <Reset mode={mode} settings={settings} setting="loops" />}
        <span className="ship-loops-stepper">
          {step(-1, "Fewer loops", Minus)}
          <span className="ship-loops-value">{loops}</span>
          {step(1, "More loops", Plus)}
        </span>
      </span>
    </div>
  );
}

/**
 * Beside the list, the mode pointed at (else the one picked): its diagram, and under it, on the modes that go by themselves,
 * Settings (the app's gear before it) under it, which opens (and shuts) their switches under it at once, nothing over them
 * moving: Fix failures (the loop), Push anyway (Merge anyway: the last arrow's words) on the two that take their last step
 * themselves, and last, while Fix failures is on, Max loops; a mode you click does nothing by itself, so it has none (Settings
 * there all the same). A row a
 * mode can never use isn't there: Settings open is as tall as its rows. Open or shut, it stays so for every mode. Pointing at a
 * switch changes nothing in the diagram: clicked, its part changes there. A row whose setting isn't as it first was has a
 * reset of its own (Reset). Nothing's ever off or dimmed: Settings opens and shuts on every mode (a mode you click has none
 * to show).
 */
function ShipCard({ mode, settings, more, onMore }: { mode: ShipMode; settings: ShipSettings; more: boolean; onMore: (open: boolean) => void }) {
  const { auto, kind } = SHIP[mode];
  const row = (key: "fix" | "anyway", label: string, shown: boolean) => (
    <label className="ship-setting" data-shown={shown || undefined}>
      <span className="label">{label}</span>
      <span className="ship-setting-end">
        {shown && <Reset mode={mode} settings={settings} setting={key} />}
        <Switch.Root className="switch" checked={settings[key]} disabled={!shown} onCheckedChange={(on) => change(mode, key, on)}>
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </span>
    </label>
  );
  return (
    <div className="menu ship-card" onKeyDown={ownKeys}>
      <div className="ship-head">
        <ShipDiagram flow={flowOf(mode, settings)} />
      </div>
      <Collapsible.Root className="ship-more" open={more} onOpenChange={onMore}>
        <Collapsible.Trigger className="ship-more-toggle">
          <span className="ship-more-label">
            <Settings size={14} aria-hidden />
            <span className="label">Settings</span>
          </span>
          <ChevronDown size={14} aria-hidden />
        </Collapsible.Trigger>
        <Collapsible.Content className="ship-settings">
          {row("fix", "Fix failures", auto)}
          {row("anyway", `${kind === "push" ? "Push" : "Merge"} anyway`, gated(mode))}
          <Loops mode={mode} settings={settings} shown={auto && settings.fix} />
        </Collapsible.Content>
      </Collapsible.Root>
    </div>
  );
}

/** The mode picked: kept at once, the page first (every task's run of the one before gone with it, each to begin again by itself). */
const pick = (mode: ShipMode) => {
  modePicked();
  void updateState(() => api.setShipMode(mode), (state) => ({ ...state, ship: { ...state.ship, mode, picked: true, runs: {} } }));
};

/** Between the menu and the button: the menu over it, its left edge the arrow's (moved left only as far as it must, to fit). */
const GAP = 6;

/**
 * Settings shut, the menu's height (and its list's) kept; open, how far it reaches down past where it sat: as much as it
 * grew, for the mode shown (its rows), so its top, its list and the diagram stay where they are.
 */
function useDrop(more: boolean, rows: string) {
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
  }, [more, rows]);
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
 * The green button's arrow and its menu (docs/design.md, Ship button), over the button, its left edge the arrow's: at its
 * list's top a toggle, Push's or the pull request's (opened on the picked mode's kind; ← and → too), and under it that kind's
 * three modes, each its icon, its name and what it does, its key at its right (1 to 3), the one picked checked; beside them,
 * the card of the one pointed at. Picked (clicked or its key), it shuts. Till it's first opened, a dot at the arrow's top right.
 */
export function ShipMenu({ ship }: { ship: ShipState }) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [pointed, setPointed] = useState<ShipMode | null>(null);
  const [kind, setKind] = useState<ShipKind>(SHIP[ship.mode].kind);
  // Settings open or shut: the same for every mode, till it's clicked again (shut each time the menu opens).
  const [more, setMore] = useState(false);
  // The one pointed at last stays shown while the pointer crosses to its card; out of the menu, the one picked again, at once
  // (the other kind shown: its mode at the picked one's place).
  const shown = pointed ?? mateIn(kind, ship.mode);
  const { content, drop, mark } = useDrop(more, `${shown} ${ship.settings[shown].fix}`);
  const { arrow, moved } = useStill(open, ship);
  const toggle = (next: boolean) => {
    if (next && !ship.opened) opened();
    if (next) setKind(SHIP[ship.mode].kind);
    setOpen(next);
    if (next) return;
    setPointed(null);
    setMore(false);
  };
  const showKind = (next: ShipKind) => {
    setKind(next);
    setPointed(null);
  };
  // ← and →: Push's three or the pull request's. 1 to 3: that mode picked, and the menu shut, as a click on it does.
  const keyed = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      return showKind(e.key === "ArrowLeft" ? "push" : "pr");
    }
    const mode = /^[1-3]$/.test(e.key) ? SHIP_KINDS[kind][Number(e.key) - 1] : undefined;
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
          <ShipModes ship={ship} kind={kind} onKind={showKind} shown={shown} point={setPointed} />
          <ShipCard mode={shown} settings={ship.settings[shown]} more={more} onMore={(next) => (next && mark(), setMore(next))} />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * The menu's list: its toggle, then the kind's three modes (in the same three places, whichever kind: so a row focused stays
 * so), the one picked checked; pointed at or focused, its card shows.
 */
function ShipModes({ ship, kind, onKind, shown, point }: { ship: ShipState; kind: ShipKind; onKind: (kind: ShipKind) => void; shown: ShipMode; point: (mode: ShipMode) => void }) {
  return (
    <div className="menu ship-list">
      <div className="ship-kinds">
        <Segmented label="Kind" value={kind} segments={KINDS} onChange={onKind} words />
      </div>
      <DropdownMenu.RadioGroup className="ship-modes" value={ship.mode} onValueChange={(value) => isShipMode(value) && pick(value)}>
        {SHIP_KINDS[kind].map((mode, i) => {
          const Icon = SHIP_ICON[mode];
          return (
            // A place, not a mode: the row focused stays so as the kind changes.
            <DropdownMenu.RadioItem key={i} value={mode} className="menu-item menu-choice" data-shown={mode === shown || undefined} onPointerEnter={() => point(mode)} onFocus={() => point(mode)}>
              <Icon size={14} className="menu-choice-icon" />
              <span className="menu-choice-words">
                <Face mode={mode} />
                <Face mode={SHIP_KINDS[kind === "push" ? "pr" : "push"][i] ?? mode} mate />
              </span>
              {mode === ship.mode ? <Check size={14} className="menu-key ship-check" aria-hidden /> : <Keys keys={String(i + 1)} className="menu-key" />}
            </DropdownMenu.RadioItem>
          );
        })}
      </DropdownMenu.RadioGroup>
    </div>
  );
}
