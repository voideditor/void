import { useQueryClient } from "@tanstack/react-query";
import { Command } from "cmdk";
import { Check, ChevronDown, ChevronRight, Plug, Zap } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { AiSettings, Effort, ModelOption, ProviderStatus } from "../shared/types";
import { usePopupBounds } from "./popups";
import { aiSettingsKey, useAiSettings, useSetEffort, useSetFast } from "./queries";

const EFFORT_NAMES: Record<Effort, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "Extra", max: "Max" };

/** What the pill says after the model's name: its effort (picked, else its default), where it has levels. */
function effortOf(model: ModelOption, settings: AiSettings): string {
  const effort = model.efforts.length > 1 ? (settings.efforts[model.id] ?? model.defaultEffort) : undefined;
  return effort ? ` ${EFFORT_NAMES[effort]}` : "";
}

/** Picked, a model, its effort or its fast mode: the menu stays open, closed only by clicking off it (or Escape). */
const stayOpen = (event: Event) => event.preventDefault();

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
 * can be told, where it can: how hard it thinks (Effort, a menu of its levels) and its fast mode. With no provider yet, a way to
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
            {effortOf(model, settings)}
          </span>
          {model.fast && settings.fast[model.id] && <Zap size={12} fill="currentColor" className="pill-fast" />}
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
              onPick={onChange}
            />
          ) : (
            <ListedModels groups={groups} picked={model.id} onPick={onChange} />
          )}
          {(levels || model.fast) && <DropdownMenu.Separator className="menu-separator" />}
          {levels && <EffortMenu model={model} effort={settings.efforts[model.id] ?? model.defaultEffort} />}
          {model.fast && <FastToggle model={model} on={settings.fast[model.id] === true} />}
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
            <DropdownMenu.RadioItem key={m.id} value={m.id} className="menu-item" onSelect={stayOpen}>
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
 * How hard the model thinks: Effort, its level beside it, its levels in a menu beside that, the one picked checked, its
 * default Recommended. With none picked and no default known (an agent's own), it says Default, and none's checked.
 */
function EffortMenu({ model, effort }: { model: ModelOption; effort: Effort | undefined }) {
  const setEffort = useSetEffort();
  const bounds = usePopupBounds();
  const pick = (next: string) => {
    const level = model.efforts.find((e) => e === next);
    if (level) setEffort(model.id, level);
  };
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className="menu-item">
        <span className="label">Effort</span>
        <span className="menu-value">{effort ? EFFORT_NAMES[effort] : "Default"}</span>
        <ChevronRight size={12} className="menu-sub-chevron" />
      </DropdownMenu.SubTrigger>
      <DropdownMenu.Portal>
        <DropdownMenu.SubContent className="menu effort-menu" sideOffset={2} alignOffset={-5} {...bounds}>
          <DropdownMenu.RadioGroup value={effort ?? ""} onValueChange={pick}>
            {model.efforts.map((level) => (
              <DropdownMenu.RadioItem key={level} value={level} className="menu-item" onSelect={stayOpen}>
                <span className="label">{EFFORT_NAMES[level]}</span>
                {level === model.defaultEffort && <span className="menu-badge">Recommended</span>}
                <DropdownMenu.ItemIndicator className="menu-check">
                  <Check size={12} />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.SubContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

/** The model's fast mode, on or off: a lightning bolt where a check would be, filled while it's on; the menu stays open. */
function FastToggle({ model, on }: { model: ModelOption; on: boolean }) {
  const setFast = useSetFast();
  return (
    <DropdownMenu.CheckboxItem className="menu-item" checked={on} onCheckedChange={(next) => setFast(model.id, next)} onSelect={stayOpen}>
      <span className="label">Fast</span>
      <Zap size={12} className="menu-check" fill={on ? "currentColor" : "none"} aria-hidden />
    </DropdownMenu.CheckboxItem>
  );
}
