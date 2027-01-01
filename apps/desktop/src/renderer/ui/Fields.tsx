import clsx from "clsx";
import type { KeyboardEvent, PointerEvent, ReactNode } from "react";
import { keepTyping, usePanelKit } from "../RightClickMenu";

/**
 * A thing's settings in its menu (docs/design.md, Fields in a menu: a trigger's schedule, which pull requests): rows that touch, each
 * one pointed at with a row's background, each a click anywhere on it (Mathew's calls, Dec 31: "half of the lines are hoverable half of
 * them aren't"; "there's this gap here between the options").
 */

/** Keys typed in a menu's fields stay in them: the menu would take them (its letters, its arrows, Tab), all but Escape, which closes it. */
export const ownKeys = (e: KeyboardEvent) => e.key !== "Escape" && e.stopPropagation();

/**
 * A press on a row's own room, not on its control: its control's, as a label's is (a field the keys; a picker or a menu's button its
 * list, as a press on it would; anything else, a week's days, the focus). Only one in the row itself: React passes it a press in its
 * picker's list too, which is elsewhere on the page (a portal), and that's the list's.
 */
function pressControl(e: PointerEvent<HTMLElement>): void {
  const { target } = e;
  if (e.button !== 0 || !(target instanceof Element) || !e.currentTarget.contains(target) || target.closest("input, button, .chips")) return;
  const control = e.currentTarget.querySelector<HTMLElement>("input, button");
  if (!control) return;
  e.preventDefault();
  if (!control.matches("[role=combobox], [aria-haspopup]")) return control.focus();
  const { pointerId, clientX, clientY, screenX, screenY } = e;
  control.dispatchEvent(new window.PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerType: "mouse", pointerId, clientX, clientY, screenX, screenY }));
}

/**
 * A row of a menu's fields: its name (`label`, a plain word or two in --muted: How often, Time, Branches) at its left, its control at
 * its right (a picker, a field, a week's days), the whole row pointed at and pressed as one, its control's own room darker under the
 * pointer (a button in a row: ui.css); the keys typed in it its own (ownKeys). `top`: its control may take more lines than one
 * (chips), its name level with their first. `several`: its controls are several (a week's days, a count and what of): pointed at as
 * one, but a press on its own room is no one control's.
 */
export function FieldRow({ label, top = false, several = false, children }: { label?: string; top?: boolean; several?: boolean; children: ReactNode }) {
  return (
    <div className={clsx("fields-row", top && "top")} onPointerDown={several ? undefined : pressControl} onKeyDown={ownKeys}>
      {label && <span className="fields-label">{label}</span>}
      {children}
    </div>
  );
}

/** A name over rows of choices (Run when), as a field's name is (--muted), on a row of its own; nothing to press. */
export function FieldsHeading({ children }: { children: ReactNode }) {
  const kit = usePanelKit();
  return <kit.Label className="fields-heading">{children}</kit.Label>;
}

/**
 * A choice that's on or off, a row of its own (a pull request's events, Include drafts): a menu's checkbox entry, its bullet at its
 * left (CheckBullet), its words, all one target with one cursor, toggled by a click anywhere on it, Enter or Space, its menu staying open
 * (Mathew's calls, Dec 31: "very nice looking bullet points ... and then you just check"; "I can't click include drafts to flip the switch").
 */
export function CheckRow({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  const kit = usePanelKit();
  return (
    <kit.CheckboxItem
      className="menu-item panel-item check-row"
      checked={checked}
      onCheckedChange={onChange}
      onSelect={(e) => e.preventDefault()}
      onPointerMove={keepTyping}
      onPointerLeave={keepTyping}
    >
      <CheckBullet on={checked} />
      <span className="label">{children}</span>
    </kit.CheckboxItem>
  );
}

/**
 * A choice's bullet, small and quiet (Mathew's call, Dec 31: "the bullets should be like extremely subtle and small and nice looking"):
 * off, a ring; on, a disc with its check cut out of it, as a plan's done step is; in --muted, both.
 */
export function CheckBullet({ on }: { on: boolean }) {
  return (
    <svg className={clsx("check-bullet", on && "on")} width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      {on ? (
        <>
          <circle cx="7" cy="7" r="6" />
          <path d="m4.4 7.2 1.8 1.8 3.5-3.7" />
        </>
      ) : (
        <circle cx="7" cy="7" r="5.4" />
      )}
    </svg>
  );
}
