import clsx from "clsx";
import { Popover } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement, type RefObject } from "react";
import { LABEL_COLORS, LOOKS, sameLook, SYMBOLS, type Label, type Look } from "../shared/labels";
import type { ThreadInfo } from "../shared/types";
import { freeTag, groupOf, labelFor, renameLabel, setLabel } from "./labels";
import { usePopupBounds } from "./popups";
import type { MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import { BlankTagIcon, GroupIcon } from "./ui/GroupIcon";
import { Keys } from "./ui/Keys";

/**
 * The group picker (docs/design.md, Group tag), a row's tag's and its menu's Group ›'s alike: every look a group can have, at
 * once, a group each (the user's call, Dec 23: "not be a dropdown row-like menu but instead just shw all of the icon colors that
 * you can ever pick (linear, colors) in 1-2 rows and you can give each one a particular title"), and the picked one's title.
 */

/** A row's group changed from its tag: all the groups, and what picking one does (to a picked row's, every one picked). */
export type Relabel = { labels: Label[]; onChange: (id: string | null) => void };

/**
 * What a picker changes: the groups; the one its sessions are all in (`picked`), or whether they're all in none (`none`); what
 * picking one does; `close`, it shut (`from`, what's in it). `focus`: the picked look focused as it opens (a popover's; a
 * submenu opened from the keys has it so too).
 */
type Picking = { labels: Label[]; picked: Label | null; none: boolean; onPick: (id: string | null) => void; close: (from: Element) => void; focus?: boolean };

/** Shuts the menu `el`'s in, as Escape does (Radix's, on the document). */
const shut = (el: Element) => el.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

/** The tags, a row; under them, the status symbols, None at the row's end. */
const TAGS = LABEL_COLORS.length;

/** What a look is, said: "Red tag", or a status symbol's name ("Done"). */
const lookWords = (look: Look) => (look.icon === "tag" ? `${look.color.charAt(0).toUpperCase()}${look.color.slice(1)} tag` : (SYMBOLS.find((s) => s.icon === look.icon)?.name ?? ""));

/** A look's title: its group's, else what it is. */
const titleOf = (labels: Label[], look: Look) => labelFor(labels, look)?.name || lookWords(look);

/** Which of its choices a button is: a look, by its place in LOOKS, or None. */
const choiceOf = (el: EventTarget | null) => (el instanceof HTMLElement ? el.dataset.look : undefined);

/** Where an arrow key takes the focus from a look (`at`, its place): to the one beside it, or above or below it. */
const moves = (at: number): Partial<Record<string, number>> => ({ ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - TAGS, ArrowDown: at + TAGS });

function GroupPicker({ labels, picked, none, onPick, close, focus = false }: Picking) {
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // A title typed with none picked: the look picked next takes it.
  const pending = useRef("");
  // Clicked, a look's title is there to type at once; while it's typed in, no look's tooltip (Escape the picker's, not a tooltip's).
  const [titling, setTitling] = useState(false);
  const [typing, setTyping] = useState(false);
  /** `choice` picked: a look's group (made, its first time, with what's typed for it), or none. */
  const choose = (choice: string) => {
    const look = LOOKS[Number(choice)];
    if (!look) return onPick(null);
    const titled = picked ? "" : pending.current;
    pending.current = "";
    const group = groupOf(look, titled);
    if (titled.trim()) renameLabel(group.id, titled);
    onPick(group.id);
  };
  /** Picked as a click picks: its title then to type, the picker open. */
  const pickToTitle = (choice: string) => {
    choose(choice);
    setTitling(true);
    field.current?.focus();
    field.current?.select();
  };
  const buttons = () => [...(root.current?.querySelectorAll<HTMLButtonElement>("button[data-look]") ?? [])];
  // Open from the keys (a popover, or a submenu G opened, its focus on it), the picked one focused, the arrows then going round.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const menu = root.current?.closest('[role="menu"]');
      if (!focus && !(menu && document.activeElement === menu)) return;
      const at = root.current;
      (at?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]') ?? at?.querySelector<HTMLButtonElement>("button[data-look]"))?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus]);
  /** Its own keys, not its menu's (finding an entry by its words, Tab kept out): the arrows, a look's number, Enter. Escape shuts it. */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") return;
    e.stopPropagation();
    const choice = choiceOf(e.target);
    if (choice === undefined) return;
    const all = buttons();
    const at = all.findIndex((b) => b === e.target);
    const to = moves(at)[e.key];
    if (to !== undefined) all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
    else if (/^[1-9]$/.test(e.key)) {
      choose(String(Number(e.key) - 1));
      close(e.currentTarget);
    } else if (e.key === "Enter" || e.key === " ") pickToTitle(choice);
    else return;
    e.preventDefault();
  };
  const look = (l: Look, i: number) => {
    const key = i < 9 ? String(i + 1) : undefined;
    const title = titleOf(labels, l);
    return (
      // Its title over the tags, under the status symbols: never over the other row's looks.
      <Tip key={i} passive off={typing} side={i < TAGS ? "top" : "bottom"} label={<>{title}{key && <Keys keys={key} className="tip-keys" />}</>}>
        <button
          type="button"
          className={clsx("icon-button small group-look", picked && sameLook(picked, l) && "on")}
          aria-label={title}
          aria-pressed={!!picked && sameLook(picked, l)}
          data-look={i}
          data-key={key}
          // A look's number, pressed in its menu (Group's G, then 1): picked and shut, as an entry's key does; clicked, its title's there to type.
          onClick={(e) => (e.detail === 0 ? (choose(String(i)), close(e.currentTarget)) : pickToTitle(String(i)))}
        >
          <GroupIcon look={l} />
        </button>
      </Tip>
    );
  };
  return (
    <div ref={root} className="group-picker" role="group" aria-label="Group" onKeyDown={onKeyDown}>
      <div className="group-looks-row">{LOOKS.slice(0, TAGS).map(look)}</div>
      <div className="group-looks-row">
        {LOOKS.slice(TAGS).map((l, i) => look(l, TAGS + i))}
        <button type="button" className={clsx("group-none", none && "on")} aria-pressed={none} data-look="none" onClick={() => pickToTitle("none")}>
          None
        </button>
      </div>
      <TitleField key={picked?.id ?? "none"} inputRef={field} label={picked} labels={labels} focus={titling} pendingRef={pending} onTyping={setTyping} onTitle={(look) => choose(String(LOOKS.indexOf(look)))} close={close} />
    </div>
  );
}

/**
 * The picked group's title, simply there (no modes): what's typed is its title, kept as it's left (Enter, elsewhere, the picker
 * shut). With none picked, what's typed goes to the look picked next, or, Enter, to the first tag with no title (freeTag).
 */
function TitleField({ inputRef, label, labels, focus, pendingRef, onTyping, onTitle, close }: { inputRef: RefObject<HTMLInputElement | null>; label: Label | null; labels: Label[]; focus: boolean; pendingRef: RefObject<string>; onTyping: (typing: boolean) => void; onTitle: (look: Look) => void; close: (from: Element) => void }) {
  const [name, setName] = useState(label?.name ?? "");
  const typed = useRef(name);
  const id = label?.id;
  const keep = () => {
    if (id) renameLabel(id, typed.current);
  };
  useEffect(
    () => () => {
      if (id) renameLabel(id, typed.current);
    },
    [id],
  );
  // A look clicked: its title picked out, to type over.
  useEffect(() => {
    if (!focus) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focus, inputRef]);
  return (
    <input
      ref={inputRef}
      className="input"
      aria-label="Title"
      placeholder="Title"
      value={name}
      onChange={(e) => {
        setName((typed.current = e.target.value));
        if (!id) pendingRef.current = e.target.value;
      }}
      onFocus={() => onTyping(true)}
      onBlur={() => {
        onTyping(false);
        keep();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        const free = id ? undefined : freeTag(labels);
        if (free && typed.current.trim()) onTitle(free);
        else keep();
        close(e.currentTarget);
      }}
    />
  );
}

/**
 * A menu's Group › for sessions (`chats`, one or many picked): its look picked while all of them are in one group, None while
 * none of them is in one. G opens it, and a look's number (1 to 9, the tags in order) picks it: right-click, G, 1, the first,
 * the menu shut (the user's call, Dec 22).
 */
export function labelMenu(labels: Label[], chats: ThreadInfo[]): MenuEntry {
  const ids = chats.map((c) => c.id);
  const groups = chats.map((c) => labels.find((l) => l.id === c.labelId) ?? null);
  const [first = null] = groups;
  const picked = groups.every((g) => g === first) ? first : null;
  const none = groups.length > 0 && groups.every((g) => g === null);
  return { label: "Group", key: "g", submenu: [{ id: "groups", panel: <GroupPicker labels={labels} picked={picked} none={none} onPick={(id) => setLabel(ids, id)} close={shut} /> }] };
}

/**
 * The group picker from `trigger` (a row's tag), lined up with its left edge, as a menu from a button at a row's start is. Not
 * modal: a click elsewhere shuts it and does what it does (the next row's tag, its own picker). Opened from the keys, its picked
 * look's focused; clicked open, the focus stays.
 */
export function LabelPicker({ labels, value, onChange, trigger }: { labels: Label[]; value: string | null; onChange: (id: string | null) => void; trigger: ReactElement }) {
  const bounds = usePopupBounds();
  const [open, setOpen] = useState(false);
  const [byKeys, setByKeys] = useState(false);
  const picked = labels.find((l) => l.id === value) ?? null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal={false}>
      <Popover.Trigger asChild onPointerDown={() => setByKeys(false)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setByKeys(true)}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="menu group-picker-menu" align="start" side="bottom" sideOffset={4} {...bounds} onOpenAutoFocus={(e) => e.preventDefault()}>
          <GroupPicker labels={labels} picked={picked} none={!picked} onPick={onChange} close={() => setOpen(false)} focus={byKeys} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * A session's group where its row starts, before its title (`className`, its place there): yours, a button, its tag or status
 * symbol (with none, the blank tag, only while the row's pointed at or its picker's open), whose picker changes it (`relabel`); a
 * teammate's, its look alone, its title its tooltip.
 */
export function RowGroup({ label, relabel, className }: { label: Label | undefined; relabel: Relabel | undefined; className: string }) {
  const title = label && (label.name || lookWords(label));
  const name = title ? `Group: ${title}` : "Group";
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
        <Tip label={title}>
          <span className="group-mark" role="img" aria-label={name}>
            <GroupIcon look={label} />
          </span>
        </Tip>
      )}
    </span>
  );
}
