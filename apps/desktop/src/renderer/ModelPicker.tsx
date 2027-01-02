import { Command } from "cmdk";
import { ChevronDown, ChevronRight, Plug, Unplug, Zap } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { onAnotherAccount } from "../shared/chatSettings";
import { accountOf, titleOf } from "../shared/providers";
import type { AiSettings, Effort, ModelOption } from "../shared/types";
import { api } from "./api";
import { LostProvider, PlanUsage } from "./ModelMenuNotes";
import { MENU_INSET, usePopupBounds } from "./popups";
import { PROVIDER_FILTER, ProviderRail, type Groups } from "./ProviderRail";
import { aiSettingsKey, queryClient, setEffort, setFast, useAiSettings } from "./queries";
import { Tip } from "./Tip";
import { useInstantSub } from "./RightClickMenu";
import { reachLink } from "./settingsLinks";

const EFFORT_NAMES: Record<Effort, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

/** What the pill says after the model's name: its effort (picked, else its default), where it has levels. */
function effortOf(model: ModelOption, effort: Effort | undefined): string {
  const shown = model.efforts.length > 1 ? effort : undefined;
  return shown ? ` ${EFFORT_NAMES[shown]}` : "";
}

/**
 * A model's effort and fast mode as the picker shows them, and how they change: a chat's own (`chat`, shared/chatSettings.ts),
 * else the latest new tasks start with (the task box's, Settings').
 */
function tuningOf(model: ModelOption, settings: AiSettings, chat: ModelPickerProps["chat"]) {
  if (chat) return { ...chat, effort: chat.effort ?? model.defaultEffort };
  const onEffort = (effort: Effort) => setEffort(model.id, effort);
  return { effort: settings.efforts[model.id] ?? model.defaultEffort, fast: settings.fast[model.id] === true, onEffort, onFast: (on: boolean) => setFast(model.id, on) };
}

/** Picked, a model, its effort or its fast mode: the menu stays open, closed only by clicking off it (or Escape). */
const stayOpen = (event: Event) => event.preventDefault();

/** With more models than this, they're searched for, not just listed. */
const LISTED = 10;

/** How far Effort's levels float off the model menu's edge: as far as its providers' card does at its other side (`.model-menu-rail`). */
const LEVELS_GAP = 4;

/** Effort's levels' menu, as wide as `.effort-menu` is. */
const LEVELS_WIDTH = 112;

/** Effort's levels' rows (`--control-sm`). */
const LEVEL_ROW = 24;

const modelKey = (provider: string) => `void.model-menu-model.${provider}`;

/** Remember picks from either model list, including All providers. Seed the original model on the first switch. */
function rememberPicks(settings: AiSettings, current: ModelOption, onChange: (id: string) => void) {
  return (id: string) => {
    const next = settings.models.find((m) => m.id === id);
    if (!next) return;
    const from = modelKey(current.provider);
    if (next.provider !== current.provider && !localStorage.getItem(from)) localStorage.setItem(from, current.id);
    localStorage.setItem(modelKey(next.provider), next.id);
    onChange(next.id);
  };
}

/**
 * Follow the pill even if the active model changes when settings refresh. With one provider, always show its icon as selected.
 * `lost`, a lost provider looked at: its models are shown, disabled, the chat's own picked still.
 */
function showing(settings: AiSettings, model: ModelOption, { showAll, lost }: { showAll: boolean; lost: string | null }) {
  const { providers } = settings;
  const groups: Groups = providers
    .map((provider) => {
      const title = titleOf(provider, providers);
      return { provider, title, account: title === provider.name ? null : accountOf(provider, providers), models: settings.models.filter((m) => m.provider === provider.id) };
    })
    .filter((g) => g.models.length > 0 || g.provider.off);
  const looked = groups.find((g) => g.provider.id === lost && g.provider.off);
  const group = looked ?? (showAll && groups.length > 1 ? undefined : groups.find((g) => g.provider.id === model.provider));
  // How much of the picked model's plan is used: its 5-hour and weekly limits.
  const its = providers.find((p) => p.id === model.provider);
  const usage = its?.off ? [] : (its?.usage ?? []).slice(0, 2);
  return { groups, on: group?.provider.id ?? null, shown: group ? [group] : groups.filter((g) => g.models.length > 0), lostOne: group?.provider.off ? group : null, usage };
}

/** Wait for Radix to size and focus the menu before revealing the selection in each scrollable list. */
function useMenuFocus(open: boolean, many: boolean) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const root = menu.current;
      root?.querySelector<HTMLInputElement>("[cmdk-input]")?.focus();
      root?.querySelector('.model-menu-rail [aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
      root?.querySelector(".model-menu-models :is([data-checked], [aria-checked=true])")?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, many]);
  return menu;
}

/**
 * Its providers' + (Add provider): the menu shut, Settings opened on Providers (`onOpenSettings`), the focus left for its search
 * there, not given back to the pill behind it as the menu shuts.
 */
function useAddProvider(close: () => void, onOpenSettings: () => void) {
  const leaving = useRef(false);
  return {
    onAdd: () => {
      leaving.current = true;
      close();
      onOpenSettings();
    },
    onCloseAutoFocus: (event: Event) => {
      if (leaving.current) event.preventDefault();
      leaving.current = false;
    },
  };
}

/** What the pill says: its model, with its effort and a bolt while Fast's on; an unplugged plug before one whose provider's lost. */
function PillWords({ model, tuned }: { model: ModelOption; tuned: ReturnType<typeof tuningOf> }) {
  return (
    <>
      {model.off && <Unplug size={14} />}
      <span className="pill-label">
        {model.label}
        {effortOf(model, tuned.effort)}
      </span>
      {model.fast && tuned.fast && <Zap size={12} fill="currentColor" className="pill-fast" />}
      <ChevronDown size={12} className="pill-chevron" />
    </>
  );
}

interface ModelPickerProps {
  /** A chat's own model; the latest new tasks start with when unset. */
  value?: string | undefined;
  /** A chat's own effort and fast mode, and their changes; unset, the latest new tasks start with (setEffort, setFast). */
  chat?: { effort: Effort | undefined; fast: boolean; onEffort: (effort: Effort) => void; onFast: (on: boolean) => void } | undefined;
  onChange: (model: string) => void;
  onOpenSettings: () => void;
}

/**
 * The composer's model, either the chat's own (`value`) or the default. The menu shows the active model's provider
 * unless All providers was chosen. Effort and Fast apply to the selected model. With no provider yet, link to Settings.
 */
export function ModelPicker({ value, chat, onChange, onOpenSettings }: ModelPickerProps) {
  const settings = useAiSettings();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [lost, setLost] = useState<string | null>(null);
  const bounds = usePopupBounds();
  const many = (settings?.models.length ?? 0) > LISTED;
  const menu = useMenuFocus(open, many);
  const adding = useAddProvider(() => setOpen(false), onOpenSettings);
  if (!settings) return null;
  // A model whose provider was removed: the same on another of its accounts, else the default, as its replies go; one whose
  // provider's lost stays, disabled.
  const model = settings.models.find((m) => m.id === value) ?? onAnotherAccount(settings.models, value) ?? settings.models.find((m) => m.id === settings.model) ?? settings.models.at(0);
  if (!model) {
    return (
      <button type="button" className="pill" onClick={onOpenSettings} onPointerEnter={reachLink} onFocus={reachLink}>
        <Plug size={14} />
        <span className="pill-label">Add provider</span>
      </button>
    );
  }
  const tuned = tuningOf(model, settings, chat);
  const { groups, on, shown, lostOne, usage } = showing(settings, model, { showAll, lost });
  const pick = rememberPicks(settings, model, onChange);
  const filterBy = (id: string | null) => {
    setShowAll(id === null);
    const group = groups.find((g) => g.provider.id === id);
    // None of a lost one's models can be picked: they're only looked at.
    setLost(group?.provider.off ? id : null);
    if (!id || !group || group.provider.off || id === model.provider) return;
    const choices = group.models;
    const last = localStorage.getItem(modelKey(id));
    const next = choices.find((m) => m.id === last) ?? choices.find((m) => m.id === settings.model) ?? choices[0];
    if (next) pick(next.id);
  };
  // Read again as it opens: an agent's models' levels are learned as they're used.
  const onOpenChange = (next: boolean) => {
    if (next) {
      setShowAll(localStorage.getItem(PROVIDER_FILTER) === "");
      setLost(null);
      void queryClient.invalidateQueries({ queryKey: aiSettingsKey });
      void api.readUsage().catch(() => {});
    }
    setOpen(next);
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="pill" aria-label="Model" data-off={model.off}>
          <PillWords model={model} tuned={tuned} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content ref={menu} className="menu model-menu" data-limits={usage.length || undefined} align="end" sideOffset={6} {...bounds} onCloseAutoFocus={adding.onCloseAutoFocus}>
          {/* Always, with one provider too: its + (Add provider) is there whatever's connected. */}
          <ProviderRail groups={groups} filter={on} onFilter={filterBy} onAdd={adding.onAdd} />
          <div className="model-menu-main">
            <div className="model-menu-models">
              {many ? <SearchedModels groups={shown} picked={model.id} onPick={pick} /> : <ListedModels groups={shown} picked={model.id} onPick={pick} />}
            </div>
            <DropdownMenu.Separator className="menu-separator" />
            {lostOne && <LostProvider provider={lostOne.provider} title={lostOne.title} />}
            <EffortMenu model={model} effort={tuned.effort} disabled={model.efforts.length < 2 || !!model.off} onPick={tuned.onEffort} />
            <FastToggle on={model.fast === true && tuned.fast} disabled={!model.fast || !!model.off} onToggle={tuned.onFast} />
            {usage.length > 0 && <PlanUsage limits={usage} />}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** A model's name in its row; cut short (an ellipsis), pointed at, said whole in a tooltip. On the name, not the row: cmdk's rows keep their own pointer moves. */
function ModelName({ label }: { label: string }) {
  return (
    <Tip label={label} side="right" cut>
      <span className="label">{label}</span>
    </Tip>
  );
}

/**
 * Many models, searched: keys stay in the search and its list, not the menu's own (which would jump to an entry by its first
 * letter). Typed into, it searches the models shown, the provider picked's (every one's on All providers): what's typed
 * never changes which is picked, and another clicked, its models are searched for the same. A provider's name, its group's
 * heading, is only read out (`.model-menu`'s CSS hides it), but for one of several accounts, shown by whose it is; a separator
 * between one provider's and the next's.
 */
function SearchedModels({ groups, picked, onPick }: { groups: Groups; picked: string; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  return (
    <Command className="command" label="Models" defaultValue={picked} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
      <Command.Input className="command-input" placeholder="Search models" value={query} onValueChange={setQuery} />
      <Command.List className="command-list">
        <Command.Empty className="command-empty">No models found</Command.Empty>
        {groups.map(({ provider, title, account, models }, i) => (
          <Fragment key={provider.id}>
            {i > 0 && <Command.Separator className="menu-separator" />}
            <Command.Group heading={account ?? title} data-account={account !== null || undefined}>
              {models.map((m) => (
                <Command.Item key={m.id} value={m.id} keywords={[m.label, title]} className="menu-item" disabled={!!m.off} data-checked={m.id === picked || undefined} onSelect={() => onPick(m.id)}>
                  <ModelName label={m.label} />
                </Command.Item>
              ))}
            </Command.Group>
          </Fragment>
        ))}
      </Command.List>
    </Command>
  );
}

/** Few models, listed: a separator between one provider's and the next's, its name only read out (the group's label), but one of several accounts' whose it is. */
function ListedModels({ groups, picked, onPick }: { groups: Groups; picked: string; onPick: (id: string) => void }) {
  return (
    <DropdownMenu.RadioGroup value={picked} onValueChange={onPick}>
      {groups.map(({ provider, title, account, models }, i) => (
        <DropdownMenu.Group key={provider.id} aria-label={title}>
          {i > 0 && <DropdownMenu.Separator className="menu-separator" />}
          {account !== null && <DropdownMenu.Label className="menu-label">{account}</DropdownMenu.Label>}
          {models.map((m) => (
            <DropdownMenu.RadioItem key={m.id} value={m.id} className="menu-item" disabled={!!m.off} onSelect={stayOpen}>
              <ModelName label={m.label} />
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.Group>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

/** Crossing the model list on the way to Effort's levels doesn't focus a Radix item. Give the pointer
 * time to reach the submenu while it's moving toward it, then close if it settles anywhere else. */
function useEffortTravel(sub: ReturnType<typeof useInstantSub>) {
  const stop = useRef<() => void>(undefined);
  const cancel = () => stop.current?.();
  useEffect(() => cancel, [sub.open]);
  const leave = (event: ReactPointerEvent) => {
    if (!sub.open || event.pointerType !== "mouse") return;
    cancel();
    const box = sub.content.current?.getBoundingClientRect();
    const close = () => {
      cancel();
      sub.onOpenChange(false);
    };
    if (!box) return close();
    const center = box.left + box.width / 2;
    let timer = window.setTimeout(close, 200);
    let distance = Math.abs(event.clientX - center);
    const move = (e: PointerEvent) => {
      if (e.clientY < box.top || e.clientY > box.bottom) return;
      const next = Math.abs(e.clientX - center);
      if (next >= distance) return;
      distance = next;
      window.clearTimeout(timer);
      timer = window.setTimeout(close, 200);
    };
    document.addEventListener("pointermove", move);
    stop.current = () => {
      document.removeEventListener("pointermove", move);
      window.clearTimeout(timer);
      stop.current = undefined;
    };
  };
  return { cancel, leave };
}

/**
 * How hard the model thinks: Effort, its level beside it, its levels in a small menu beside that, the one picked by its
 * background (no check, as every menu); disabled where it has none. With none picked and no default known (an agent's own),
 * it says Default, and none's picked.
 */
function EffortMenu({ model, effort, disabled, onPick }: { model: ModelOption; effort: Effort | undefined; disabled: boolean; onPick: (effort: Effort) => void }) {
  const bounds = usePopupBounds();
  const row = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ side: MENU_INSET + LEVELS_GAP, align: -MENU_INSET });
  const pick = (next: string) => {
    const level = model.efforts.find((e) => e === next);
    if (level) onPick(level);
  };
  // Beside the menu, LEVELS_GAP off its edge, its first level level with Effort, as a submenu's first entry is with its own;
  // where that would run past the window's foot, up a whole level at a time till it fits, so a level is always level with
  // Effort (the last, at most). At its right where there's room; else at its left (Radix turns it), past its providers' card
  // where that reaches down beside them.
  const onOpenChange = (open: boolean) => {
    const at = row.current?.getBoundingClientRect();
    const menu = row.current?.closest(".model-menu");
    if (!open || !at || !menu) return;
    const room = bounds.collisionBoundary?.getBoundingClientRect() ?? { right: document.documentElement.clientWidth, bottom: document.documentElement.clientHeight };
    const over = at.top + model.efforts.length * LEVEL_ROW + MENU_INSET - (room.bottom - bounds.collisionPadding);
    const align = -MENU_INSET - Math.min(Math.max(0, Math.ceil(over / LEVEL_ROW)), model.efforts.length - 1) * LEVEL_ROW;
    const side = MENU_INSET + LEVELS_GAP;
    const rail = menu.querySelector(".model-menu-rail")?.getBoundingClientRect();
    const top = at.top + align;
    const besideRail = !!rail && at.right + side + LEVELS_WIDTH + bounds.collisionPadding > room.right && rail.bottom > top && rail.top < top + 2 * MENU_INSET + model.efforts.length * LEVEL_ROW;
    setPlace({ side: besideRail ? side + menu.getBoundingClientRect().left - rail.left : side, align });
  };
  // Open the moment it's pointed at (Radix waits 100ms).
  const sub = useInstantSub(null, onOpenChange);
  const travel = useEffortTravel(sub);
  return (
    <DropdownMenu.Sub open={sub.open} onOpenChange={sub.onOpenChange}>
      <DropdownMenu.SubTrigger
        ref={row}
        className="menu-item"
        disabled={disabled}
        {...sub.trigger}
        onPointerEnter={travel.cancel}
        onPointerLeave={travel.leave}
      >
        <span className="label">Effort</span>
        {!disabled && <span className="menu-value">{effort ? EFFORT_NAMES[effort] : "Default"}</span>}
        <ChevronRight size={12} className="menu-sub-chevron" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        {/* Its near side bridges the gap to Effort (`.effort-menu::before`), so the way there never leaves both. Left back
            onto Effort, it stays open; anywhere else, it shuts. */}
        <DropdownMenu.SubContent
          ref={sub.content}
          className="menu effort-menu"
          sideOffset={place.side}
          alignOffset={place.align}
          {...bounds}
          onPointerEnter={travel.cancel}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse" && !(event.relatedTarget instanceof Node && row.current?.contains(event.relatedTarget))) sub.onOpenChange(false);
          }}
        >
          <DropdownMenu.RadioGroup value={effort ?? ""} onValueChange={pick}>
            {model.efforts.map((level) => (
              <DropdownMenu.RadioItem key={level} value={level} className="menu-item" onSelect={stayOpen}>
                <span className="label">{EFFORT_NAMES[level]}</span>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

/** The model's fast mode, on or off: a lightning bolt, filled while it's on; the menu stays open. Disabled where it has none. */
function FastToggle({ on, disabled, onToggle }: { on: boolean; disabled: boolean; onToggle: (on: boolean) => void }) {
  return (
    <DropdownMenu.CheckboxItem className="menu-item" checked={on} disabled={disabled} onCheckedChange={onToggle} onSelect={stayOpen}>
      <span className="label">Fast</span>
      <Zap size={12} className="menu-icon" fill={on ? "currentColor" : "none"} aria-hidden />
    </DropdownMenu.CheckboxItem>
  );
}
