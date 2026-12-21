import clsx from "clsx";
import { Command } from "cmdk";
import { ChevronDown, ChevronRight, LayoutGrid, Plug, Plus, Zap } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Fragment, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { AiSettings, Effort, ModelOption, ProviderStatus } from "../shared/types";
import { MENU_INSET, usePopupBounds } from "./popups";
import { ProviderIcon } from "./ProviderIcon";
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

/** Effort's levels' menu, as wide as `.effort-menu` is. */
const LEVELS_WIDTH = 112;

/** Effort's levels' rows (`--control-sm`). */
const LEVEL_ROW = 24;

type Groups = { provider: ProviderStatus; models: ModelOption[] }[];

/** Only the explicit All providers choice ("") applies across chats. Ignore provider IDs saved by older versions. */
const PROVIDER_FILTER = "void.model-menu-provider";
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

/** Follow the pill even if the active model changes when settings refresh. With one provider, always show its icon as selected. */
function showing(settings: AiSettings, model: ModelOption, showAll: boolean) {
  const groups = settings.providers.map((provider) => ({ provider, models: settings.models.filter((m) => m.provider === provider.id) })).filter((g) => g.models.length > 0);
  const group = showAll && groups.length > 1 ? undefined : groups.find((g) => g.provider.id === model.provider);
  return { groups, on: group?.provider.id ?? null, shown: group ? [group] : groups };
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
  const bounds = usePopupBounds();
  const many = (settings?.models.length ?? 0) > LISTED;
  const menu = useMenuFocus(open, many);
  if (!settings) return null;
  // A model whose provider has gone falls back to the default, as its replies do.
  const model = settings.models.find((m) => m.id === value) ?? settings.models.find((m) => m.id === settings.model) ?? settings.models.at(0);
  if (!model) {
    return (
      <button type="button" className="pill" onClick={onOpenSettings} onPointerEnter={reachLink} onFocus={reachLink}>
        <Plug size={14} />
        <span className="pill-label">Add provider</span>
      </button>
    );
  }
  const levels = model.efforts.length > 1;
  const tuned = tuningOf(model, settings, chat);
  const { groups, on, shown } = showing(settings, model, showAll);
  const pick = rememberPicks(settings, model, onChange);
  const filterBy = (id: string | null) => {
    setShowAll(id === null);
    if (!id || id === model.provider) return;
    const choices = groups.find((g) => g.provider.id === id)?.models;
    if (!choices) return;
    const last = localStorage.getItem(modelKey(id));
    const next = choices.find((m) => m.id === last) ?? choices.find((m) => m.id === settings.model) ?? choices[0];
    if (next) pick(next.id);
  };
  // Read again as it opens: an agent's models' levels are learned as they're used.
  const onOpenChange = (next: boolean) => {
    if (next) {
      setShowAll(localStorage.getItem(PROVIDER_FILTER) === "");
      void queryClient.invalidateQueries({ queryKey: aiSettingsKey });
    }
    setOpen(next);
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="pill" aria-label="Model">
          <span className="pill-label">
            {model.label}
            {effortOf(model, tuned.effort)}
          </span>
          {model.fast && tuned.fast && <Zap size={12} fill="currentColor" className="pill-fast" />}
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content ref={menu} className="menu model-menu" align="end" sideOffset={6} {...bounds}>
          {/* Always, with one provider too: its + (Add provider) is there whatever's connected. */}
          <ProviderRail
            groups={groups}
            filter={on}
            onFilter={filterBy}
            onAdd={() => {
              setOpen(false);
              onOpenSettings();
            }}
          />
          <div className="model-menu-main">
            <div className="model-menu-models">
              {many ? <SearchedModels groups={shown} picked={model.id} onPick={pick} /> : <ListedModels groups={shown} picked={model.id} onPick={pick} />}
            </div>
            <DropdownMenu.Separator className="menu-separator" />
            <EffortMenu model={model} effort={tuned.effort} disabled={!levels} onPick={tuned.onEffort} />
            <FastToggle on={model.fast === true && tuned.fast} disabled={!model.fast} onToggle={tuned.onFast} />
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/**
 * The providers' icons, a card floating at the menu's left (`.model-menu-rail`): All providers first, with two or more; one
 * clicked, its models alone and its last choice restored. All providers only changes the filter. Last, + (AddProvider).
 */
function ProviderRail({ groups, filter, onFilter, onAdd }: { groups: Groups; filter: string | null; onFilter: (id: string | null) => void; onAdd: () => void }) {
  const click = (id: string | null) => {
    if (id === null) localStorage.setItem(PROVIDER_FILTER, "");
    else localStorage.removeItem(PROVIDER_FILTER);
    onFilter(id);
  };
  return (
    <div className="model-menu-rail" role="group" aria-label="Providers">
      {groups.length > 1 && (
        <Tip label="All providers" side="left">
          <button type="button" className={clsx("icon-button small", filter === null && "on")} aria-label="All providers" aria-pressed={filter === null} onClick={() => click(null)}>
            <LayoutGrid size={14} />
          </button>
        </Tip>
      )}
      {groups.map(({ provider }) => (
        <Tip key={provider.id} label={provider.name} side="left">
          <button
            type="button"
            className={clsx("icon-button small", filter === provider.id && "on")}
            aria-label={provider.name}
            aria-pressed={filter === provider.id}
            onClick={() => click(provider.id)}
          >
            <ProviderIcon provider={provider} />
          </button>
        </Tip>
      ))}
      <AddProvider onAdd={onAdd} />
    </div>
  );
}

/**
 * The providers' +: clicked, says what it's for, a menu of one at its left, level with it, Add provider, which shuts the model menu and opens
 * Settings on Providers (`onAdd`), where one's added: Settings read as the + is reached (reachLink), so it opens whole.
 */
function AddProvider({ onAdd }: { onAdd: () => void }) {
  const bounds = usePopupBounds();
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="icon-button small" aria-label="Add provider" onPointerEnter={reachLink} onFocus={reachLink}>
          <Plus size={14} />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" side="left" align="center" sideOffset={6} {...bounds}>
          <DropdownMenu.Item className="menu-item" onSelect={onAdd}>
            <Plug size={14} />
            <span className="label">Add provider</span>
          </DropdownMenu.Item>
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
 * heading, is only read out (`.model-menu`'s CSS hides it); a separator between one provider's and the next's.
 */
function SearchedModels({ groups, picked, onPick }: { groups: Groups; picked: string; onPick: (id: string) => void }) {
  const [query, setQuery] = useState("");
  return (
    <Command className="command" label="Models" defaultValue={picked} onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
      <Command.Input className="command-input" placeholder="Search models" value={query} onValueChange={setQuery} />
      <Command.List className="command-list">
        <Command.Empty className="command-empty">No models found</Command.Empty>
        {groups.map(({ provider, models }, i) => (
          <Fragment key={provider.id}>
            {i > 0 && <Command.Separator className="menu-separator" />}
            <Command.Group heading={provider.name}>
              {models.map((m) => (
                <Command.Item key={m.id} value={m.id} keywords={[m.label, provider.name]} className="menu-item" data-checked={m.id === picked || undefined} onSelect={() => onPick(m.id)}>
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

/** Few models, listed: a separator between one provider's and the next's, its name only read out (the group's label). */
function ListedModels({ groups, picked, onPick }: { groups: Groups; picked: string; onPick: (id: string) => void }) {
  return (
    <DropdownMenu.RadioGroup value={picked} onValueChange={onPick}>
      {groups.map(({ provider, models }, i) => (
        <DropdownMenu.Group key={provider.id} aria-label={provider.name}>
          {i > 0 && <DropdownMenu.Separator className="menu-separator" />}
          {models.map((m) => (
            <DropdownMenu.RadioItem key={m.id} value={m.id} className="menu-item" onSelect={stayOpen}>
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
 * How hard the model thinks: Effort, its level beside it, its levels in a small menu beside that (opening upward, its last
 * level with Effort), the one picked by its background (no check, as every menu); disabled where it has none. With none
 * picked and no default known (an agent's own), it says Default, and none's picked.
 */
function EffortMenu({ model, effort, disabled, onPick }: { model: ModelOption; effort: Effort | undefined; disabled: boolean; onPick: (effort: Effort) => void }) {
  const bounds = usePopupBounds();
  const row = useRef<HTMLDivElement>(null);
  const [sideOffset, setSideOffset] = useState(2);
  const pick = (next: string) => {
    const level = model.efforts.find((e) => e === next);
    if (level) onPick(level);
  };
  // At the menu's right where there's room; else at its left, outside it (Effort's row starts after Fast's, the row they share).
  const onOpenChange = (open: boolean) => {
    const at = row.current?.getBoundingClientRect();
    const menu = row.current?.closest(".menu")?.getBoundingClientRect();
    if (!open || !at || !menu) return;
    const end = bounds.collisionBoundary?.getBoundingClientRect().right ?? document.documentElement.clientWidth;
    setSideOffset(at.right + 2 + LEVELS_WIDTH + bounds.collisionPadding <= end ? 2 : 2 + at.left - menu.left - MENU_INSET);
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
        <DropdownMenu.SubContent
          ref={sub.content}
          className="menu effort-menu"
          sideOffset={sideOffset}
          alignOffset={-(MENU_INSET + (model.efforts.length - 1) * LEVEL_ROW)}
          {...bounds}
          onPointerEnter={travel.cancel}
          onPointerLeave={(event) => {
            if (event.pointerType === "mouse") sub.onOpenChange(false);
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
