import { useQueryClient } from "@tanstack/react-query";
import { Command } from "cmdk";
import { Check, ChevronDown, Plug } from "lucide-react";
import { DropdownMenu, Slider } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import type { AiSettings, Effort, ModelOption, ProviderStatus } from "../shared/types";
import { usePopupBounds } from "./popups";
import { aiSettingsKey, useAiSettings, useSetEffort, useSetFast } from "./queries";

declare module "react" {
  interface CSSProperties {
    /** A slider's level's place along it: 0 at its first, 1 at its last. */
    "--at"?: number;
  }
}

const EFFORT_NAMES: Record<Effort, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

/** What the pill says of the model besides its name: its effort, where it isn't its default, and Fast, where that's on. */
function tuning(model: ModelOption, settings: AiSettings): string {
  const effort = settings.efforts[model.id];
  return [effort && effort !== model.defaultEffort ? EFFORT_NAMES[effort] : null, settings.fast[model.id] ? "Fast" : null].map((said) => (said ? ` · ${said}` : "")).join("");
}

/** With more models than this, they're searched for, not just listed. */
const LISTED = 10;

type Groups = { provider: ProviderStatus; models: ModelOption[] }[];

interface ModelPickerProps {
  /** A chat's own model; the default model when unset. */
  value?: string | undefined;
  onChange: (model: string) => void;
  onOpenSettings: () => void;
}

/**
 * The model replies come from, in a composer, by provider (searched, with many); under them in its menu, what that model
 * can be told, where it can: how hard it thinks (a slider of its levels) and its fast mode. With no provider yet, a way to
 * Settings instead.
 */
export function ModelPicker({ value, onChange, onOpenSettings }: ModelPickerProps) {
  const settings = useAiSettings();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const bounds = usePopupBounds();
  const many = (settings?.models.length ?? 0) > LISTED;
  // With many, straight into the search once the menu has put the focus in itself.
  useEffect(() => {
    if (!open || !many) return;
    const frame = requestAnimationFrame(() => search.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open, many]);
  if (!settings) return null;
  // A model whose provider has gone falls back to the default, as its replies do.
  const model = settings.models.find((m) => m.id === value) ?? settings.models.find((m) => m.id === settings.model) ?? settings.models.at(0);
  if (!model) {
    return (
      <button type="button" className="pill" onClick={onOpenSettings}>
        <Plug size={14} />
        <span className="pill-label">Connect a provider</span>
      </button>
    );
  }
  const levels = model.efforts.length > 1;
  const groups = settings.providers.map((provider) => ({ provider, models: settings.models.filter((m) => m.provider === provider.id) })).filter((g) => g.models.length > 0);
  // Read again as it opens: an agent's models' levels are learned as they're used.
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) void client.invalidateQueries({ queryKey: aiSettingsKey });
  };
  return (
    <DropdownMenu.Root open={open} onOpenChange={onOpenChange}>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="pill" aria-label="Model">
          <span className="pill-label">
            {model.label}
            {tuning(model, settings)}
          </span>
          <ChevronDown size={12} className="pill-chevron" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu model-menu" align="end" sideOffset={6} {...bounds}>
          {many ? (
            <SearchedModels
              groups={groups}
              picked={model.id}
              search={search}
              onPick={(id) => {
                onChange(id);
                setOpen(false);
              }}
            />
          ) : (
            <ListedModels groups={groups} picked={model.id} onPick={onChange} />
          )}
          {(levels || model.fast) && <DropdownMenu.Separator className="menu-separator" />}
          {levels && <EffortSlider model={model} effort={settings.efforts[model.id] ?? model.defaultEffort} />}
          {model.fast && <FastSwitch model={model} on={settings.fast[model.id] === true} />}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Many models, searched: keys stay in the search and its list, not the menu's own (which would jump to an entry by its first letter). */
function SearchedModels({ groups, picked, search, onPick }: { groups: Groups; picked: string; search: RefObject<HTMLInputElement | null>; onPick: (id: string) => void }) {
  return (
    <Command className="command" label="Models" onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
      <Command.Input ref={search} className="command-input" placeholder="Search models" />
      <Command.List className="command-list">
        <Command.Empty className="command-empty">No models found</Command.Empty>
        {groups.map(({ provider, models }) => (
          <Command.Group key={provider.id} heading={provider.name}>
            {models.map((m) => (
              <Command.Item key={m.id} value={m.id} keywords={[m.label, provider.name]} className="menu-item" onSelect={() => onPick(m.id)}>
                <span className="label">{m.label}</span>
                {m.id === picked && <Check size={12} className="menu-check" />}
              </Command.Item>
            ))}
          </Command.Group>
        ))}
      </Command.List>
    </Command>
  );
}

function ListedModels({ groups, picked, onPick }: { groups: Groups; picked: string; onPick: (id: string) => void }) {
  return (
    <DropdownMenu.RadioGroup value={picked} onValueChange={onPick}>
      {groups.map(({ provider, models }, i) => (
        <DropdownMenu.Group key={provider.id}>
          {i > 0 && <DropdownMenu.Separator className="menu-separator" />}
          <DropdownMenu.Label className="menu-label">{provider.name}</DropdownMenu.Label>
          {models.map((m) => (
            <DropdownMenu.RadioItem key={m.id} value={m.id} className="menu-item">
              <span className="label">{m.label}</span>
              <DropdownMenu.ItemIndicator className="menu-check">
                <Check size={12} />
              </DropdownMenu.ItemIndicator>
            </DropdownMenu.RadioItem>
          ))}
        </DropdownMenu.Group>
      ))}
    </DropdownMenu.RadioGroup>
  );
}

/**
 * How hard the model thinks: its levels on a slider, dragged or clicked, or moved a level by ← and → while it's highlighted;
 * the menu stays open. With none picked and no default known (an agent's own), it says Default, and has no thumb.
 */
function EffortSlider({ model, effort }: { model: ModelOption; effort: Effort | undefined }) {
  const setEffort = useSetEffort();
  const levels = model.efforts;
  const at = effort ? levels.indexOf(effort) : -1;
  const pick = (index: number) => {
    const level = levels[index];
    if (level && index !== at) setEffort(model.id, level);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    // The thumb, once dragged, has the focus and moves itself.
    if (!by || event.target !== event.currentTarget) return;
    event.preventDefault();
    pick(Math.min(Math.max(at + by, 0), levels.length - 1));
  };
  return (
    <DropdownMenu.Item className="menu-item menu-slider" onSelect={(event) => event.preventDefault()} onKeyDown={onKeyDown}>
      <span className="label">Effort</span>
      <span className="menu-value">{effort ? EFFORT_NAMES[effort] : "Default"}</span>
      <Slider.Root
        className="slider"
        aria-label="Effort"
        min={0}
        max={levels.length - 1}
        step={1}
        value={[at]}
        onValueChange={([index]) => index !== undefined && pick(index)}
        data-unset={at < 0 ? "" : undefined}
      >
        <Slider.Track className="slider-track">
          {levels.map((level, i) => (
            <span key={level} className="slider-level" style={{ "--at": i / (levels.length - 1) }} />
          ))}
          <Slider.Range className="slider-range" />
        </Slider.Track>
        <Slider.Thumb className="slider-thumb" tabIndex={-1} />
      </Slider.Root>
    </DropdownMenu.Item>
  );
}

/** The model's fast mode, on or off: a switch's look on a checkbox item, the menu staying open. */
function FastSwitch({ model, on }: { model: ModelOption; on: boolean }) {
  const setFast = useSetFast();
  const state = on ? "checked" : "unchecked";
  return (
    <DropdownMenu.CheckboxItem className="menu-item" checked={on} onCheckedChange={(next) => setFast(model.id, next)} onSelect={(event) => event.preventDefault()}>
      <span className="label">Fast</span>
      <span className="switch" data-state={state} aria-hidden>
        <span className="switch-thumb" data-state={state} />
      </span>
    </DropdownMenu.CheckboxItem>
  );
}
