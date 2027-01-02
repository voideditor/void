import clsx from "clsx";
import { Popover } from "radix-ui";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { LABEL_COLORS, lookName, LOOKS, sameLook, titleOf, type Label, type Look } from "../shared/labels";
import type { ThreadInfo } from "../shared/types";
import { groupOf, labelFor, renameLabel, setLabel } from "./labels";
import { MENU_INSET, usePopupBounds } from "./popups";
import type { MenuEntry } from "./RightClickMenu";
import { Tip } from "./Tip";
import { BlankTagIcon, GroupIcon } from "./ui/GroupIcon";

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

/**
 * Every choice, as the picker shows them: none (the blank tag) and the tags, a row; under them, the status symbols. A choice's
 * number is its place in the first row: 0, none; the tags', 1 to 9.
 */
const CHOICES: (Look | null)[] = [null, ...LOOKS];
const ROW = LABEL_COLORS.length + 1;

/** What a look is, said: "Red tag", or a status symbol's name ("Done"). */
const lookWords = (look: Look) => (look.icon === "tag" ? `${lookName(look)} tag` : lookName(look));

/** A look's title, said: its group's, else what it is. */
const lookTitle = (labels: Label[], look: Look) => {
  const group = labelFor(labels, look);
  return group ? titleOf(group) : lookWords(look);
};

/** Which of its choices a button is: a look, by its place in LOOKS, or none. */
const choiceOf = (el: EventTarget | null) => (el instanceof HTMLElement ? el.dataset.look : undefined);

/** Where an arrow key takes the focus from a look (`at`, its place): to the one beside it, or above or below it. */
const moves = (at: number): Partial<Record<string, number>> => ({ ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - ROW, ArrowDown: at + ROW });

function GroupPicker({ labels, picked, none, onPick, close, focus = false }: Picking) {
  const root = useRef<HTMLDivElement>(null);
  /** `choice` picked: a look's group (made, its first time, titled with its look's own name), or none. */
  const choose = (choice: string) => {
    const look = LOOKS[Number(choice)];
    onPick(look ? groupOf(look).id : null);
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
    const keyed = all.find((b) => b.dataset.key === e.key)?.dataset.look;
    if (to !== undefined) all[Math.max(0, Math.min(all.length - 1, to))]?.focus();
    else if (keyed !== undefined) {
      choose(keyed);
      close(e.currentTarget);
    } else if (e.key === "Enter" || e.key === " ") choose(choice);
    else return;
    e.preventDefault();
  };
  /**
   * A choice's button (`at`, its place in CHOICES: a look's, or the blank tag's, none's), no tooltip over it (the user's call, Dec
   * 23: "the tooltips o the tag picker are super buggy ... no tooltip k?"): its title's in the field under the looks once it's
   * picked, and read aloud by its label.
   */
  const option = (l: Look | null, at: number) => {
    const choice = l ? String(at - 1) : "none";
    const on = l ? !!picked && sameLook(picked, l) : none;
    return (
      <button
        key={choice}
        type="button"
        className={clsx("icon-button small group-look", on && "on")}
        aria-label={l ? lookTitle(labels, l) : "None"}
        aria-pressed={on}
        data-look={choice}
        data-key={at < ROW ? String(at) : undefined}
        // Pressed, it takes the focus, as a button does: a title being typed is kept and left, the next one's shown, not focused
        // (the user's call, Dec 23: "when i click other tags it shouldnt kepe them focused if i was editing anothe tag").
        // A look's number, pressed in its menu (Group's G, then 1): picked and shut, as an entry's key does; clicked, picked, the picker
        // open, its title under it there to change, the focus left where it is (the user's call, Dec 23: "it shouldnt autofocus the
        // title of the tag oly when the user does sohuld that happen").
        onClick={(e) => (e.detail === 0 ? (choose(choice), close(e.currentTarget)) : choose(choice))}
      >
        {l ? <GroupIcon look={l} /> : <BlankTagIcon />}
      </button>
    );
  };
  return (
    <div ref={root} className="group-picker" role="group" aria-label="Group" onKeyDown={onKeyDown}>
      <div className="group-looks-row">{CHOICES.slice(0, ROW).map(option)}</div>
      <div className="group-looks-row">{CHOICES.slice(ROW).map((l, i) => option(l, ROW + i))}</div>
      {/* Its looks, then its title, a menu's line between (the user's call, Dec 23: "maybe divider line and c name?"). */}
      <div className="menu-separator" role="separator" />
      {/* With none picked, its title None, there as a title is but not to pick out or type in: no tag to name (the user's calls,
          Dec 23: "for notag it shouldnt ket me select/type in a title yea?", "it should show the title for notag None but just not
          let u select it"). */}
      {picked ? <TitleField label={picked} /> : <input className="input" aria-label="Title" value="None" readOnly tabIndex={-1} onMouseDown={(e) => e.preventDefault()} />}
    </div>
  );
}

/** What's typed in a picker's title, and for which group. */
type Draft = { id: string; text: string };

/**
 * The picked group's title, simply there (no modes), focused only as you click or tab into it, never for you, and left as
 * another look's pressed (the user's calls, Dec 23: "the focus of the title box thing focuses and unfcosuses each time i click a
 * tag its shit dont do that", "when i click other tags it shouldnt kepe them focused if i was editing anothe tag"): its title
 * (titleOf: its name, else its look's own, "Red", "Backlog"), there to change, nothing picked out till it's clicked into, then
 * all of it (the user's call, Dec 23: "the default names of the tags should appear in title ... allow user to change it
 * obvoisouly and dont start it preselected"). What's typed is its title, kept as it's left (Enter, which only leaves it,
 * elsewhere, another look picked, the picker shut; blank, its look's own again).
 */
function TitleField({ label }: { label: Label }) {
  const { id } = label;
  const [draft, setDraft] = useState<Draft | null>(null);
  const typed = useRef<Draft | null>(null);
  // Another group picked: what was typed is the one before's (kept as it's left), its own title shown.
  if (draft && draft.id !== id) setDraft(null);
  const text = draft?.id === id ? draft.text : titleOf(label);
  const keep = () => {
    const was = typed.current;
    if (was) renameLabel(was.id, was.text);
  };
  useEffect(
    () => () => {
      const was = typed.current;
      if (!was || was.id !== id) return;
      renameLabel(was.id, was.text);
      typed.current = null;
    },
    [id],
  );
  return (
    <input
      className="input"
      aria-label="Title"
      placeholder={lookName(label)}
      value={text}
      onChange={(e) => {
        const next = { id, text: e.target.value };
        typed.current = next;
        setDraft(next);
      }}
      // Pressed into, all of it picked out at once, to type over, no caret first (the user's calls, Dec 23: "clicking on the input box
      // for tag should sleect whole thing", "i see the cursor blinker for split second then it selects; it should immediatly select
      // though"), as an address bar is; once it's focused, a press places the caret, a drag picks.
      onMouseDown={(e) => {
        const field = e.currentTarget;
        if (document.activeElement === field) return;
        e.preventDefault();
        field.focus();
        field.select();
      }}
      onBlur={keep}
      // Enter: its title kept and the field left, the picker still open (the user's call, Dec 23: "pressing enter shouldnt close
      // it it should just unfocus the tagname").
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
    />
  );
}

/**
 * A menu's Group › for sessions (`chats`, one or many picked): its look picked while all of them are in one group, None while
 * none of them is in one. → opens it (a › entry has no letter: Mathew's call, Dec 31; G till then), and a look's number (1 to 9,
 * the tags in order) picks it: right-click, →, 1, the first, the menu shut (the user's call, Dec 22).
 */
export function labelMenu(labels: Label[], chats: ThreadInfo[]): MenuEntry {
  const ids = chats.map((c) => c.id);
  const groups = chats.map((c) => labels.find((l) => l.id === c.labelId) ?? null);
  const [first = null] = groups;
  const picked = groups.every((g) => g === first) ? first : null;
  const none = groups.length > 0 && groups.every((g) => g === null);
  return { label: "Group", submenu: [{ id: "groups", panel: <GroupPicker labels={labels} picked={picked} none={none} onPick={(id) => setLabel(ids, id)} close={shut} /> }] };
}

/**
 * How far in a picker's first look is from its menu's edge (its border and padding, MENU_INSET; its row's, 4: ui.css): the menu
 * that far out from its tag, so its blank tag's right under it (the user's call, Dec 23: "the none tag is fully haligned with
 * the tag buton").
 */
const LOOK_IN = MENU_INSET + 4;

/**
 * The group picker from `trigger` (a row's tag), its first look (the blank tag, none) right under it (LOOK_IN), as a menu from a
 * button at a row's start is lined up with it. Modal, as a menu is: a click outside only shuts it, nothing under it clicked (the
 * user's call, Dec 23: "clicking outside of it closes it but doesnt immeditately clcik on the thing u clicked on"). Opened from
 * the keys, its picked look's focused; clicked open, the focus stays.
 */
export function LabelPicker({ labels, value, onChange, trigger }: { labels: Label[]; value: string | null; onChange: (id: string | null) => void; trigger: ReactElement }) {
  const bounds = usePopupBounds();
  // Its blank tag under its tag wherever that is: its left edge free to come nearer the window's than another menu's (a sidebar
  // row's tag, 14 in, puts it 5 in).
  const edge = bounds.collisionPadding;
  const padding = { top: edge, right: edge, bottom: edge, left: 0 };
  const [open, setOpen] = useState(false);
  const [byKeys, setByKeys] = useState(false);
  const picked = labels.find((l) => l.id === value) ?? null;
  return (
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger asChild onPointerDown={() => setByKeys(false)} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setByKeys(true)}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="menu group-picker-menu" align="start" alignOffset={-LOOK_IN} side="bottom" sideOffset={4} {...bounds} collisionPadding={padding} onOpenAutoFocus={(e) => e.preventDefault()}>
          <GroupPicker labels={labels} picked={picked} none={!picked} onPick={onChange} close={() => setOpen(false)} focus={byKeys} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * A session's group where its row starts, before its title (`className`, its place there; the user's calls, Dec 23: "on the left
 * of its title"; Dec 26: "tag goes to left of title in projectboard/sidebar"): yours, a button, its tag or status symbol (with
 * none, the blank tag, only while the row's pointed at or its picker's open), whose picker changes it (`relabel`); a teammate's,
 * its look alone, its title its tooltip.
 */
export function RowGroup({ label, relabel, className }: { label: Label | undefined; relabel?: Relabel | undefined; className: string }) {
  const title = label && titleOf(label);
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
