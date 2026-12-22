import { Command } from "cmdk";
import { Check, ChevronLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { Popover } from "radix-ui";
import { useState, type KeyboardEvent, type ReactElement, type ReactNode } from "react";
import { LABEL_COLORS, type Label, type LabelColor } from "../shared/labels";
import type { AppState, ThreadInfo } from "../shared/types";
import { api } from "./api";
import { usePopupBounds } from "./popups";
import { updateState } from "./queries";
import type { MenuEntry } from "./RightClickMenu";
import { showError } from "./ui/ErrorPopups";

const NO_LABELS: Label[] = [];

/** The labels sessions can be put under, in the order made. */
export const labelsOf = (state: AppState): Label[] => state.labels ?? NO_LABELS;

/** A session's label, if it has one that's still there. */
export const labelOf = (state: AppState, chat: Pick<ThreadInfo, "labelId">): Label | undefined => (chat.labelId ? labelsOf(state).find((l) => l.id === chat.labelId) : undefined);

/** A label's color, as a dot (`.label-dot`, tokens.css --label-*): gray, none. */
export function LabelDot({ color = "gray", hollow = false }: { color?: LabelColor | undefined; hollow?: boolean }) {
  return <span className="label-dot" data-color={color} data-hollow={hollow || undefined} aria-hidden />;
}

/** The labels as they now are: shown at once, then saved. */
function saveLabels(labels: Label[]) {
  void updateState(
    () => api.setLabels(labels),
    (s) => ({ ...s, labels }),
  ).catch((err: unknown) => showError("Couldn’t save the groups", err));
}

/** These sessions put under `labelId` (null: none): shown at once, then saved. */
export function setLabel(threadIds: string[], labelId: string | null) {
  const ids = new Set(threadIds);
  const set = (t: ThreadInfo): ThreadInfo => {
    if (!ids.has(t.id)) return t;
    const { labelId: _, ...rest } = t;
    return labelId ? { ...rest, labelId } : rest;
  };
  void updateState(
    () => api.setThreadLabel(threadIds, labelId),
    (s) => ({ ...s, threads: s.threads.map(set) }),
  ).catch((err: unknown) => showError("Couldn’t change the group", err));
}

/** The next color a new label takes: the first not taken yet (gray's the default's, never), else round again. */
const nextColor = (labels: Label[]): LabelColor => {
  const colors = LABEL_COLORS.filter((c) => c !== "gray");
  return colors.find((c) => !labels.some((l) => l.color === c)) ?? colors[labels.length % colors.length] ?? "blue";
};

/** A new label named `name`, saved; its id, to put sessions under it. */
export function makeLabel(labels: Label[], name: string, color = nextColor(labels)): Label {
  const label = { id: crypto.randomUUID(), name: name.trim(), color };
  saveLabels([...labels, label]);
  return label;
}

const editLabel = (labels: Label[], id: string, change: Partial<Omit<Label, "id">>) => saveLabels(labels.map((l) => (l.id === id ? { ...l, ...change } : l)));
const deleteLabel = (labels: Label[], id: string) => saveLabels(labels.filter((l) => l.id !== id));

/** In a menu, a field that makes a label as Enter's pressed in it (`onMade` told which), the menu then shut. */
function NewLabelField({ labels, onMade }: { labels: Label[]; onMade: (label: Label) => void }) {
  const [name, setName] = useState("");
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Escape shuts the menu (Radix's, on the document); every other key stays here, not the menu's to search its entries by.
    if (e.key === "Escape") return;
    e.stopPropagation();
    if (e.key !== "Enter" || !name.trim()) return;
    e.preventDefault();
    onMade(makeLabel(labels, name));
    setName("");
    e.currentTarget.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  };
  return (
    <div className="label-new">
      <Plus size={14} className="label-new-icon" aria-hidden />
      <input className="label-new-input" aria-label="New group" placeholder="New group…" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onKeyDown} />
    </div>
  );
}

/**
 * A menu's Label › for sessions (`chats`, one or many picked): each label by its dot, the one they all have picked; No label;
 * then a field to make one, which they're put under.
 */
export function labelMenu(labels: Label[], chats: ThreadInfo[]): MenuEntry {
  const ids = chats.map((c) => c.id);
  const all = (id: string | undefined) => chats.length > 0 && chats.every((c) => (c.labelId ?? undefined) === id);
  const known = (id: string | undefined) => !id || labels.some((l) => l.id === id);
  const none = chats.every((c) => !known(c.labelId) || !c.labelId);
  return {
    label: "Group",
    submenu: [
      { label: "No group", icon: <LabelDot hollow />, checked: none, run: () => setLabel(ids, null) },
      ...labels.map((l): MenuEntry => ({ id: l.id, label: l.name, icon: <LabelDot color={l.color} />, checked: all(l.id), run: () => setLabel(ids, l.id) })),
      "separator",
      { id: "new-label", panel: <NewLabelField labels={labels} onMade={(l) => setLabel(ids, l.id)} /> },
    ],
  };
}

/** A label's colors, each a swatch to pick, the one it has picked out. */
function Swatches({ color, onPick }: { color: LabelColor; onPick: (color: LabelColor) => void }) {
  return (
    <div className="label-swatches" role="radiogroup" aria-label="Color">
      {LABEL_COLORS.map((c) => (
        <button key={c} type="button" className="label-swatch" role="radio" aria-checked={c === color} aria-label={c} data-color={c} onClick={() => onPick(c)}>
          {c === color && <Check size={10} strokeWidth={3} />}
        </button>
      ))}
    </div>
  );
}

/**
 * A label's own page in the picker: its name typed over, its color picked, or it deleted (its sessions then under none). With
 * no label (`label` null), a new one's: its name and color, then Make label (or Enter), `onMade` told which.
 */
function LabelEditor({ label, labels, onBack, onMade }: { label: Label | null; labels: Label[]; onBack: () => void; onMade: (label: Label) => void }) {
  const [name, setName] = useState(label?.name ?? "");
  const [color, setColor] = useState<LabelColor>(label?.color ?? nextColor(labels));
  const make = () => {
    if (name.trim()) onMade(makeLabel(labels, name, color));
  };
  const rename = () => {
    if (label && name.trim() && name.trim() !== label.name) editLabel(labels, label.id, { name: name.trim() });
  };
  const recolor = (next: LabelColor) => {
    setColor(next);
    if (label) editLabel(labels, label.id, { color: next });
  };
  return (
    <div className="label-editor">
      <div className="label-editor-head">
        <button type="button" className="icon-button small" aria-label="Back" onClick={() => (rename(), onBack())}>
          <ChevronLeft size={14} />
        </button>
        <span className="label-editor-title">{label ? "Edit group" : "New group"}</span>
      </div>
      <input
        className="input"
        aria-label="Group name"
        placeholder="Group name"
        value={name}
        autoFocus
        onChange={(e) => setName(e.target.value)}
        onBlur={rename}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          if (!label) return make();
          rename();
          onBack();
        }}
      />
      <Swatches color={color} onPick={recolor} />
      {label ? (
        <>
          <div className="menu-separator" />
          <button
            type="button"
            className="menu-item danger label-delete"
            onClick={() => {
              deleteLabel(labels, label.id);
              onBack();
            }}
          >
            <Trash2 size={14} />
            <span className="label">Delete group</span>
          </button>
        </>
      ) : (
        <button type="button" className="button primary small label-make" disabled={!name.trim()} onClick={make}>
          Make group
        </button>
      )}
    </div>
  );
}

const NEW = "__new__";

/**
 * A label picker, opened from `trigger`: its labels to search, pick, make (New label, or what's searched if none's called
 * that) or edit (each one's pencil). The board's box's (its dot, where the expander was) and a board row's (its label's dot).
 */
export function LabelPicker({ labels, value, onChange, trigger, side = "top", align = "start" }: {
  labels: Label[];
  value: string | null;
  onChange: (id: string | null) => void;
  trigger: ReactElement;
  side?: "top" | "bottom";
  align?: "start" | "end";
}) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const typed = query.trim();
  const exists = labels.some((l) => l.name.toLowerCase() === typed.toLowerCase());
  const show = (next: boolean) => {
    setOpen(next);
    if (next) return;
    setQuery("");
    setEditing(null);
  };
  const pick = (id: string | null) => {
    onChange(id);
    show(false);
  };
  const edited = labels.find((l) => l.id === editing);
  const item = ({ key, name, dot, id, edit }: { key: string; name: string; dot: ReactNode; id: string | null; edit?: () => void }) => (
    <Command.Item key={key} value={key} keywords={[name]} className="menu-item label-item" data-checked={value === id || undefined} onSelect={() => pick(id)}>
      {dot}
      <span className="label">{name}</span>
      {edit && (
        <button
          type="button"
          className="row-button label-edit"
          aria-label={`Edit ${name}`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            edit();
          }}
        >
          <Pencil size={12} />
        </button>
      )}
    </Command.Item>
  );
  const page = editing === NEW || edited ? (
    <LabelEditor key={editing} label={edited ?? null} labels={labels} onBack={() => setEditing(null)} onMade={(l) => pick(l.id)} />
  ) : (
    <Command className="command" label="Groups" defaultValue={value ?? "none"} filter={(_, search, keywords) => (keywords?.[0]?.toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0)}>
      <Command.Input className="command-input" placeholder="Search groups…" value={query} onValueChange={setQuery} />
      <Command.List className="command-list label-list">
        {item({ key: "none", name: "No group", dot: <LabelDot hollow />, id: null })}
        {labels.map((l) => item({ key: l.id, name: l.name, dot: <LabelDot color={l.color} />, id: l.id, edit: () => setEditing(l.id) }))}
        <Command.Separator className="menu-separator" alwaysRender />
        {typed && !exists ? (
          <Command.Item value="make" keywords={[typed]} forceMount className="menu-item" onSelect={() => pick(makeLabel(labels, typed).id)}>
            <Plus size={14} />
            <span className="label">New group “{typed}”</span>
          </Command.Item>
        ) : (
          <Command.Item value={NEW} keywords={["New group"]} forceMount className="menu-item" onSelect={() => setEditing(NEW)}>
            <Plus size={14} />
            <span className="label">New group…</span>
          </Command.Item>
        )}
      </Command.List>
    </Command>
  );
  return (
    <Popover.Root modal open={open} onOpenChange={show}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="menu label-menu" align={align} side={side} sideOffset={6} {...bounds}>
          {page}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The board's box's label: its dot (with none, No label's ring), its picker above it. */
export function ComposerLabel({ labels, value, onChange }: { labels: Label[]; value: string | null; onChange: (id: string | null) => void }) {
  const picked = labels.find((l) => l.id === value);
  const name = picked ? `Group: ${picked.name}` : "Group";
  return (
    <LabelPicker
      labels={labels}
      value={value}
      onChange={onChange}
      trigger={
        <button type="button" className="icon-button composer-label" aria-label={name}>
          <LabelDot color={picked?.color} hollow={!picked} />
        </button>
      }
    />
  );
}
