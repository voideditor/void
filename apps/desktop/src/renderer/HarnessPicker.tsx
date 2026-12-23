import { Check, ChevronDown, Download, Loader2, Trash2 } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Fragment, useState } from "react";
import {
  DEFAULT_HARNESS,
  HARNESS_CATEGORIES,
  HARNESS_OPTIONS,
  harnessOf,
  harnessOption,
  type HarnessId,
  type HarnessOption,
  type HarnessStatus,
} from "../shared/harnesses";
import { installHarnessFromApp, uninstallHarnessFromApp, useHarnessStatuses } from "./harnessQueries";
import { usePopupBounds } from "./popups";
import { setHarness, useAiSettings } from "./queries";
import { showError } from "./ui/ErrorPopups";

const AVAILABLE_HARNESSES = HARNESS_OPTIONS.filter((h) => h.available);

const ITEM_STYLE = {
  height: "auto",
  minHeight: 42,
  padding: "6px 10px",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 10,
} as const;

function HarnessMenuItem({
  option,
  status,
  selected,
  busy,
  onSelect,
  onInstall,
  onUninstall,
}: {
  option: HarnessOption;
  status: HarnessStatus | undefined;
  selected: boolean;
  busy: boolean;
  onSelect: (id: HarnessId) => void;
  onInstall: (id: HarnessId) => void;
  onUninstall: (id: HarnessId) => void;
}) {
  const installed = option.id === DEFAULT_HARNESS || status?.installed !== false;
  return (
    <DropdownMenu.Item
      className="menu-item"
      disabled={busy}
      style={ITEM_STYLE}
      onSelect={(e) => {
        if (!installed) {
          e.preventDefault();
          onInstall(option.id);
          return;
        }
        onSelect(option.id);
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 2, flex: 1, minWidth: 0, lineHeight: 1.35 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontWeight: selected ? 600 : 500 }}>
          <span>{option.label}</span>
          {selected && <Check size={12} />}
        </div>
        <div style={{ fontSize: 11, color: "var(--muted, var(--text-muted))", whiteSpace: "normal", overflowWrap: "anywhere" }}>
          {option.description}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", flexShrink: 0 }}>
        {busy && <Loader2 size={13} className="spin" />}
        {!busy && !installed && (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
            <Download size={12} />
            Install
          </span>
        )}
        {!busy && installed && status?.source === "installed" && (
          <button
            type="button"
            aria-label={`Remove ${option.label}`}
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              onUninstall(option.id);
            }}
            style={{ background: "none", border: 0, padding: 4, color: "var(--muted, var(--text-muted))", cursor: "pointer" }}
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>
    </DropdownMenu.Item>
  );
}

/**
 * Grouped composer dropdown for switching, installing, and removing coding harnesses in-app
 * (Built-in, Spec-Driven, Self-Improving).
 */
export function HarnessPicker({ value, onChange = setHarness }: { value?: HarnessId | undefined; onChange?: (harness: HarnessId) => void }) {
  const settings = useAiSettings();
  const statuses = useHarnessStatuses();
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<HarnessId | null>(null);

  const active = harnessOf(value ?? settings?.harness ?? DEFAULT_HARNESS);
  const activeOption = harnessOption(active);
  const statusOf = (id: HarnessId): HarnessStatus | undefined => statuses?.find((s) => s.id === id);

  const runAction = async (id: HarnessId, label: string, work: () => Promise<void>) => {
    setBusy(id);
    try {
      await work();
    } catch (err) {
      showError(label, err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger className="pill" aria-label="Harness">
        <span className="pill-label">{activeOption.label}</span>
        <ChevronDown size={12} className="pill-chevron" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="menu"
          align="end"
          sideOffset={6}
          {...bounds}
          style={{ width: 310, maxHeight: 420, overflowY: "auto", padding: 4, display: "flex", flexDirection: "column", gap: 2 }}
        >
          {HARNESS_CATEGORIES.map((category, idx) => {
            const items = AVAILABLE_HARNESSES.filter((h) => h.category === category.id);
            if (!items.length) return null;
            return (
              <Fragment key={category.id}>
                {idx > 0 && <DropdownMenu.Separator style={{ height: 1, margin: "4px 8px", background: "var(--border, rgba(128,128,128,0.2))" }} />}
                <DropdownMenu.Label
                  style={{ padding: "4px 10px 2px", fontSize: 10, fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted, var(--text-muted))" }}
                >
                  {category.label}
                </DropdownMenu.Label>
                {items.map((option) => (
                  <HarnessMenuItem
                    key={option.id}
                    option={option}
                    status={statusOf(option.id)}
                    selected={active === option.id}
                    busy={busy === option.id}
                    onSelect={onChange}
                    onInstall={(id) => void runAction(id, "Couldn’t install harness", async () => { await installHarnessFromApp(id); onChange(id); })}
                    onUninstall={(id) => void runAction(id, "Couldn’t remove harness", async () => { await uninstallHarnessFromApp(id); if (active === id) onChange(DEFAULT_HARNESS); })}
                  />
                ))}
              </Fragment>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
