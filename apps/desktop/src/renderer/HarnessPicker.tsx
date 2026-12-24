import { AlertCircle, Check, ChevronDown, Download, Loader2, RefreshCw, Trash2 } from "lucide-react";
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
import { installHarnessFromApp, refreshHarnessStatuses, uninstallHarnessFromApp, useHarnessStatuses } from "./harnessQueries";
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

function PrereqNotice({ label, onRecheck, busy }: { label: string; onRecheck: () => void; busy: boolean }) {
  return (
    <div
      role="status"
      style={{
        margin: "4px 6px",
        padding: "8px 10px",
        borderRadius: 6,
        border: "1px solid var(--border, rgba(128,128,128,0.25))",
        background: "var(--surface-raised, rgba(128,128,128,0.08))",
        fontSize: 11,
        lineHeight: 1.4,
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
        <AlertCircle size={13} style={{ flexShrink: 0, marginTop: 1, color: "var(--warning, #d97706)" }} />
        <span>
          <strong>{label}</strong> requires <code>uv</code> to set up Python 3.12. Install it from{" "}
          <code>docs.astral.sh/uv</code>, then check again.
        </span>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={(e) => {
          e.stopPropagation();
          onRecheck();
        }}
        style={{
          alignSelf: "flex-start",
          display: "inline-flex",
          alignItems: "center",
          gap: 4,
          fontSize: 11,
          padding: "3px 8px",
          borderRadius: 4,
          border: "1px solid var(--border, rgba(128,128,128,0.3))",
          background: "transparent",
          color: "inherit",
          cursor: "pointer",
        }}
      >
        <RefreshCw size={11} className={busy ? "spin" : undefined} />
        Check again
      </button>
    </div>
  );
}

function HarnessItemTrailing({
  label,
  busy,
  installed,
  missingUv,
  removable,
  onUninstall,
}: {
  label: string;
  busy: boolean;
  installed: boolean;
  missingUv: boolean;
  removable: boolean;
  onUninstall: () => void;
}) {
  if (busy) return <Loader2 size={13} className="spin" />;
  if (missingUv) return <span style={{ fontSize: 11, color: "var(--warning, #d97706)" }}>Needs uv</span>;
  if (!installed) {
    return (
      <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11 }}>
        <Download size={12} />
        Install
      </span>
    );
  }
  if (!removable) return null;
  return (
    <button
      type="button"
      aria-label={`Remove ${label}`}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onUninstall();
      }}
      style={{ background: "none", border: 0, padding: 4, color: "var(--muted, var(--text-muted))", cursor: "pointer" }}
    >
      <Trash2 size={12} />
    </button>
  );
}

function HarnessMenuItem({
  option,
  status,
  selected,
  busy,
  onSelect,
  onInstall,
  onMissingPrereq,
  onUninstall,
}: {
  option: HarnessOption;
  status: HarnessStatus | undefined;
  selected: boolean;
  busy: boolean;
  onSelect: (id: HarnessId) => void;
  onInstall: (id: HarnessId) => void;
  onMissingPrereq: (label: string) => void;
  onUninstall: (id: HarnessId) => void;
}) {
  const installed = option.id === DEFAULT_HARNESS || status?.installed !== false;
  const missingUv = !installed && status.missingPrereq === "uv";
  const handleSelect = (e: Event) => {
    if (installed) return onSelect(option.id);
    e.preventDefault();
    if (missingUv) onMissingPrereq(option.label);
    else onInstall(option.id);
  };
  return (
    <DropdownMenu.Item
      className="menu-item"
      aria-label={!installed ? `Install ${option.label}` : option.label}
      disabled={busy}
      style={ITEM_STYLE}
      onSelect={handleSelect}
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
        <HarnessItemTrailing
          label={option.label}
          busy={busy}
          installed={installed}
          missingUv={missingUv}
          removable={installed && status?.source === "installed"}
          onUninstall={() => onUninstall(option.id)}
        />
      </div>
    </DropdownMenu.Item>
  );
}

/**
 * Grouped composer dropdown for switching, installing, and removing coding harnesses in-app
 * (Built-in, Spec-Driven, Self-Improving). Shows inline prerequisite guidance when `uv` is missing.
 */
export function HarnessPicker({ value, onChange = setHarness }: { value?: HarnessId | undefined; onChange?: (harness: HarnessId) => void }) {
  const settings = useAiSettings();
  const statuses = useHarnessStatuses();
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<HarnessId | null>(null);
  const [checking, setChecking] = useState(false);
  const [prereqLabel, setPrereqLabel] = useState<string | null>(null);

  const active = harnessOf(value ?? settings?.harness ?? DEFAULT_HARNESS);
  const activeOption = harnessOption(active);
  const statusOf = (id: HarnessId): HarnessStatus | undefined => statuses?.find((s) => s.id === id);

  const runAction = async (id: HarnessId, label: string, work: () => Promise<void>) => {
    setBusy(id);
    try {
      await work();
      setPrereqLabel(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("requires uv")) setPrereqLabel(harnessOption(id).label);
      else showError(label, err);
    } finally {
      setBusy(null);
    }
  };

  const recheckPrereqs = async () => {
    setChecking(true);
    try {
      const next = await refreshHarnessStatuses();
      if (prereqLabel && !next.some((s) => s.missingPrereq === "uv")) setPrereqLabel(null);
    } finally {
      setChecking(false);
    }
  };

  return (
    <DropdownMenu.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setPrereqLabel(null); }}>
      <DropdownMenu.Trigger className="pill" aria-label="Harness">
        <span className="pill-label">{activeOption.label}</span>
        <ChevronDown size={12} className="pill-chevron" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className="menu" align="end" sideOffset={6} {...bounds} style={{ width: 310, maxHeight: 440, overflowY: "auto", padding: 4, display: "flex", flexDirection: "column", gap: 2 }}>
          {prereqLabel && <PrereqNotice label={prereqLabel} busy={checking} onRecheck={() => void recheckPrereqs()} />}
          {HARNESS_CATEGORIES.map((category, idx) => {
            const items = AVAILABLE_HARNESSES.filter((h) => h.category === category.id);
            if (!items.length) return null;
            return (
              <Fragment key={category.id}>
                {idx > 0 && <DropdownMenu.Separator style={{ height: 1, margin: "4px 8px", background: "var(--border, rgba(128,128,128,0.2))" }} />}
                <DropdownMenu.Label style={{ padding: "4px 10px 2px", fontSize: 10, fontWeight: 600, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--muted, var(--text-muted))" }}>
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
                    onMissingPrereq={setPrereqLabel}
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
