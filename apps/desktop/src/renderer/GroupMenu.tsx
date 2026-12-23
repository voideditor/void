import clsx from "clsx";
import { ChevronLeft, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactElement, type ReactNode, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { LABEL_COLORS, SYMBOLS, type Label, type Look } from "../shared/labels";
import type { ThreadInfo } from "../shared/types";
import { useConfirm } from "./ConfirmDialog";
import { deleteLabel, editLabel, makeLabel, nextLook, renameLabel, setLabel, usesOf } from "./labels";
import { Dropdown, numbered, useMenuKit, type MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import { BlankTagIcon, GroupIcon } from "./ui/GroupIcon";
import { Keys } from "./ui/Keys";

/**
 * The group menu (docs/design.md, Group tag): a row's tag's (LabelPicker) and its menu's Group › alike, one panel in a Radix
 * menu, its entries that menu's; and a row's tag (RowGroup).
 */

/** What a group menu changes: which is picked (null: None), and what picking one does. */
type Picking = { labels: Label[]; picked: (id: string | null) => boolean; onPick: (id: string | null) => void };

/** A row's group changed from its tag: all the groups, and what picking one does (to a picked row's, every one picked). */
export type Relabel = { labels: Label[]; onChange: (id: string | null) => void };

const NEW = "__new__";

/** Shuts the menu `el`'s in, as Escape does (Radix's, on the document): before a question of its own. */
const shut = (el: Element) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

/** Kept from the entry it's in: a press on a button there never chooses the entry (Radix's, on the pointer's up or a click). */
const own = (e: SyntheticEvent) => e.stopPropagation();

/** A status symbol's name, as a group of it is named at first; a tag's, none. */
const symbolName = (look: Look) => (look.icon === "tag" ? "" : (SYMBOLS.find((s) => s.icon === look.icon)?.name ?? ""));

/** Its list (GroupList), or in its place a group's page: a new one's, or one's to edit (GroupPage). */
function GroupsMenu(props: Picking) {
  const [page, setPage] = useState<string | null>(null);
  const edited = props.labels.find((l) => l.id === page);
  if (page === NEW || edited) return <GroupPage key={page} label={edited ?? null} labels={props.labels} onBack={() => setPage(null)} onMade={(id) => props.onPick(id)} />;
  return <GroupList {...props} onEdit={setPage} onNew={() => setPage(NEW)} />;
}

/**
 * None, its word where the groups' names start but no icon (the user's call, Dec 23: "the no group shouldnt have an icon"); each
 * group by its look and its name, the one picked by its background, its key at its right (1 to 9, in order), or while it's
 * pointed at, Edit and Delete there; then New, no line over it (the user's calls, Dec 23: "dont have a fucking searchbar for
 * group picker", "Create New should be just New and sohuldnt have a divider between them").
 */
function GroupList({ labels, picked, onPick, onEdit, onNew }: Picking & { onEdit: (id: string) => void; onNew: () => void }) {
  const kit = useMenuKit();
  const confirm = useConfirm();
  /** Deleted at once if it's on nothing, the menu still open; else once the user says so, the menu shut first. */
  const remove = async (label: Label, from: Element) => {
    const used = usesOf(label.id);
    if (used > 0) {
      shut(from);
      const description = `${used === 1 ? "1 session is" : `${used} sessions are`} in it. They’ll stay, in no group. Can’t be undone.`;
      if (!(await confirm({ title: `Delete “${label.name}”?`, description, action: "Delete", danger: true }))) return;
    }
    deleteLabel(label.id);
  };
  return (
    <div className="group-menu">
      <kit.Item className="menu-item" data-checked={picked(null) || undefined} onSelect={() => onPick(null)}>
        <span className="group-none" />
        <span className="label">None</span>
      </kit.Item>
      {labels.map((label, i) => (
        <GroupItem key={label.id} label={label} index={i} picked={picked(label.id)} onPick={() => onPick(label.id)} onEdit={() => onEdit(label.id)} onDelete={(from) => void remove(label, from)} />
      ))}
      <kit.Item
        className="menu-item"
        onSelect={(e) => {
          e.preventDefault();
          onNew();
        }}
      >
        <Plus size={14} />
        <span className="label">New</span>
      </kit.Item>
    </div>
  );
}

function GroupItem({ label, index, picked, onPick, onEdit, onDelete }: { label: Label; index: number; picked: boolean; onPick: () => void; onEdit: () => void; onDelete: (from: Element) => void }) {
  const kit = useMenuKit();
  const { key } = numbered(index);
  return (
    <kit.Item className="menu-item group-item" data-key={key} aria-keyshortcuts={key} data-checked={picked || undefined} onSelect={onPick}>
      <GroupIcon look={label} />
      <span className="label">{label.name}</span>
      <span className="group-end">
        {key && <Keys keys={key} className="menu-key" hidden />}
        <span className="group-actions">
          <EntryButton label={`Edit ${label.name}`} run={onEdit}>
            <Pencil size={12} />
          </EntryButton>
          <EntryButton label={`Delete ${label.name}`} run={onDelete}>
            <Trash2 size={12} />
          </EntryButton>
        </span>
      </span>
    </kit.Item>
  );
}

/** A button at an entry's right (a group's Edit, its Delete), the pointing hand over it: it does what it says, the entry kept lit. */
function EntryButton({ label, run, children }: { label: string; run: (from: Element) => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className="row-button group-action"
      aria-label={label}
      tabIndex={-1}
      onPointerDown={own}
      onPointerUp={own}
      // The focus stays on the entry, so it stays lit.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        own(e);
        run(e.currentTarget);
      }}
    >
      {children}
    </button>
  );
}

const TAGS: Look[] = LABEL_COLORS.map((color) => ({ icon: "tag", color }));
const STATUSES: Look[] = SYMBOLS.map(({ icon, color }) => ({ icon, color }));
const lookName = (look: Look) => symbolName(look) || `${look.color.charAt(0).toUpperCase()}${look.color.slice(1)} tag`;

/**
 * The looks a group can have (the user's call, Dec 23): a row of tags, one in each color, flat; under it, Linear's status
 * symbols, each in its own color. Each a small icon button, the one picked by its background.
 */
function Looks({ look, onPick }: { look: Look; onPick: (look: Look) => void }) {
  return (
    <div className="group-looks" role="group" aria-label="Look">
      {[TAGS, STATUSES].map((looks) => (
        <div key={looks[0]?.icon} className="group-looks-row">
          {looks.map((l) => {
            const on = l.icon === look.icon && (l.icon !== "tag" || l.color === look.color);
            return (
              <button key={`${l.icon} ${l.color}`} type="button" className={clsx("icon-button small group-look", on && "on")} aria-label={lookName(l)} aria-pressed={on} onClick={() => onPick(l)}>
                <GroupIcon look={l} />
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/**
 * A group's page, in its menu's place (no modes: its name's field is simply there): Back and its title, its looks (Looks), its
 * name. A look picked puts the cursor back in the name. A new one's (`label` null): a status symbol picked names it, while its
 * name's empty or the last symbol's; Cancel and Create at its foot, or Enter (with no name, the cursor put in it). A group's
 * own: what's picked or typed is saved as it is, its name as it's left (Enter, Back, elsewhere, or the menu shut).
 */
function GroupPage({ label, labels, onBack, onMade }: { label: Label | null; labels: Label[]; onBack: () => void; onMade: (id: string) => void }) {
  const kit = useMenuKit();
  const [name, setName] = useState(label?.name ?? "");
  const [look, setLook] = useState<Look>(() => label ?? nextLook(labels));
  const field = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLDivElement>(null);
  // The name as typed, for saving as the page goes (Escape shuts the menu with no blur first).
  const typed = useRef(name);
  const id = label?.id;
  const rename = () => {
    if (id) renameLabel(id, typed.current);
  };
  useEffect(
    () => () => {
      if (id) renameLabel(id, typed.current);
    },
    [id],
  );
  const pick = (next: Look) => {
    setLook(next);
    const named = !label && (!name.trim() || name.trim() === symbolName(look));
    if (label) editLabel(label.id, next);
    // Named for it at once, its name picked out, so what's typed takes its place.
    else if (named) flushSync(() => setName((typed.current = symbolName(next))));
    field.current?.focus();
    if (named) field.current?.select();
  };
  return (
    // The menu's keys (its entries', finding one by its words, Tab kept out) aren't the page's: every key but Escape stays here.
    <div className="group-page" onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}>
      <div className="group-page-head">
        <button type="button" className="icon-button small" aria-label="Back" onClick={() => (rename(), onBack())}>
          <ChevronLeft size={14} />
        </button>
        <span className="group-page-title">{label ? "Edit group" : "New group"}</span>
      </div>
      <Looks look={look} onPick={pick} />
      <input
        ref={field}
        className="input"
        aria-label="Group name"
        placeholder="Group name"
        value={name}
        autoFocus
        onChange={(e) => setName((typed.current = e.target.value))}
        onBlur={rename}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (!label) return create.current?.click();
          rename();
          onBack();
        }}
      />
      {!label && (
        <div className="group-page-foot">
          <button type="button" className="button small" onClick={onBack}>
            Cancel
          </button>
          <kit.Item
            ref={create}
            className="button primary small menu-button"
            onSelect={(e) => {
              if (name.trim()) return onMade(makeLabel(name, look).id);
              e.preventDefault();
              field.current?.focus();
            }}
          >
            Create
          </kit.Item>
        </div>
      )}
    </div>
  );
}

/**
 * A menu's Group › for sessions (`chats`, one or many picked): None picked while none of them is in a group, a group while all
 * of them are. G opens it, and a group's number (1 to 9, in order) picks it: right-click, G, 1, the first (the user's call, Dec
 * 22).
 */
export function labelMenu(labels: Label[], chats: ThreadInfo[]): MenuEntry {
  const ids = chats.map((c) => c.id);
  const known = (id: string | undefined) => id !== undefined && labels.some((l) => l.id === id);
  const picked = (id: string | null) => chats.length > 0 && chats.every((c) => (id === null ? !known(c.labelId) : c.labelId === id));
  return { label: "Group", key: "g", submenu: [{ id: "groups", panel: <GroupsMenu labels={labels} picked={picked} onPick={(id) => setLabel(ids, id)} /> }] };
}

/** The group menu from `trigger` (a row's tag), lined up with its left edge, as a menu from a button at a row's start is. */
export function LabelPicker({ labels, value, onChange, trigger }: { labels: Label[]; value: string | null; onChange: (id: string | null) => void; trigger: ReactElement }) {
  return <Dropdown align="start" entries={[{ id: "groups", panel: <GroupsMenu labels={labels} picked={(id) => id === value} onPick={onChange} /> }]} trigger={trigger} />;
}

/**
 * A session's group where its row starts, before its title (`className`, its place there): yours, a button, its tag or status
 * symbol (with none, the blank tag, only while the row's pointed at or its menu's open), whose menu changes it (`relabel`); a
 * teammate's, its look alone, its name its tooltip.
 */
export function RowGroup({ label, relabel, className }: { label: Label | undefined; relabel: Relabel | undefined; className: string }) {
  const name = label ? `Group: ${label.name}` : "Group";
  if (relabel) {
    const button = (
      <button type="button" className="row-button group-button" aria-label={name} data-empty={label ? undefined : ""}>
        {label ? <GroupIcon look={label} /> : <BlankTagIcon />}
      </button>
    );
    return (
      <span className={className}>
        <LabelPicker labels={relabel.labels} value={label?.id ?? null} onChange={relabel.onChange} trigger={button} />
      </span>
    );
  }
  return (
    <span className={className}>
      {label && (
        <Tip label={label.name}>
          <span className="group-mark" role="img" aria-label={name}>
            <GroupIcon look={label} />
          </span>
        </Tip>
      )}
    </span>
  );
}
