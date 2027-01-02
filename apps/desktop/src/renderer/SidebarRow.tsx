import clsx from "clsx";
import type { ComponentProps, MouseEvent, ReactNode } from "react";

/** A Radix trigger's props (`asChild`) go on the row's box. */
type RowProps = {
  icon?: ReactNode;
  /** Over its icon's room, a button of its own (a session's group's tag): beside its name's button, never in it. */
  lead?: ReactNode;
  label: ReactNode;
  selected?: boolean;
  /** Its click (the row's name's button's); `e`, that click, for what needs where it was (holdHover). */
  onClick?: (e?: MouseEvent<HTMLElement>) => void;
  onDoubleClick?: () => void;
  /** dnd-kit's listeners and attributes. */
  dragProps?: object;
  /**
   * Right after its name (a project's arrow, a session's): its name's button then as wide as its name, the room after it still
   * the row's, dragged by `fill` (dnd-kit's listeners) as its name is.
   */
  after?: ReactNode;
  fill?: object | undefined;
  /** At the right end, left of the hover buttons. */
  end?: ReactNode;
  /** Shown over the label at the right end on hover. */
  buttons?: ReactNode;
} & Omit<ComponentProps<"div">, "onClick" | "onDoubleClick">;

// Anywhere on the row is a click on it but its buttons, and its ⋯ menu's entries, whose clicks React passes up to it.
const onRow = (e: MouseEvent<HTMLElement>, skip: string) => e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest(skip);

/** A sidebar row (docs/design.md, The sidebar): its icon and name, a button; what's after it; its buttons at its end. */
export function Row({ icon, lead, label, selected = false, onClick, onDoubleClick, dragProps, after, fill, end, buttons, className, ...trigger }: RowProps) {
  return (
    <div
      {...trigger}
      className={clsx("row", selected && "selected", className)}
      onClick={(e) => onRow(e, "button") && onClick?.(e)}
      onDoubleClick={(e) => onRow(e, "button:not(.row-main)") && onDoubleClick?.()}
    >
      {lead}
      <button type="button" className={clsx("row-main", after !== undefined && "fit")} aria-current={selected || undefined} {...dragProps} onClick={(e) => { if (!onDoubleClick || e.detail < 2) onClick?.(e); }}>
        {icon}
        <span className="label">{label}</span>
      </button>
      {after}
      {after !== undefined && <span className="row-fill" {...fill} />}
      {end}
      {buttons && <span className="row-buttons">{buttons}</span>}
    </div>
  );
}

/** A row's name typed over, where its label was; keep room for the menu at the end. */
export function RenameRow({ children, end, ...trigger }: ComponentProps<"div"> & { end?: ReactNode }) {
  return (
    <div {...trigger} className="row">
      <span className="row-edit">{children}</span>
      {end}
    </div>
  );
}
