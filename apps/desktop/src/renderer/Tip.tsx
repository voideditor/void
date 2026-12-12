import { Tooltip } from "radix-ui";
import { useRef, useState, type ReactElement, type ReactNode } from "react";
import { usePopupBounds } from "./popups";

/** Its words cut short (an ellipsis), its own or its label's. */
const isCut = (el: HTMLElement | null) => !!el && [el, ...el.querySelectorAll<HTMLElement>(".label")].some((e) => e.scrollWidth > e.clientWidth);

/**
 * A tooltip on `children` (which takes a ref). Its portal's there only while it's open: a long chat has hundreds. `cut`: only
 * while `children`' words are cut short, to say them whole (a menu's long model name).
 */
export function Tip({ label, side = "top", cut = false, children }: { label: ReactNode; side?: "top" | "right" | "bottom" | "left"; cut?: boolean; children: ReactElement }) {
  const [open, setOpen] = useState(false);
  // Radix types it a button; whatever it is, its words are measured.
  const trigger = useRef<HTMLButtonElement>(null);
  const bounds = usePopupBounds();
  return (
    <Tooltip.Root open={open} onOpenChange={(next) => setOpen(next && (!cut || isCut(trigger.current)))}>
      <Tooltip.Trigger ref={trigger} asChild>
        {children}
      </Tooltip.Trigger>
      {open && (
        <Tooltip.Portal>
          <Tooltip.Content className="tooltip" side={side} sideOffset={6} {...bounds}>
            {label}
          </Tooltip.Content>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  );
}
