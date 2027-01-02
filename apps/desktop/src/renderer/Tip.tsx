import { Tooltip } from "radix-ui";
import { useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { usePopupBounds } from "./popups";

/** Its words cut short (an ellipsis), its own or its label's. */
const isCut = (el: HTMLElement | null) => !!el && [el, ...el.querySelectorAll<HTMLElement>(".label")].some((e) => e.scrollWidth > e.clientWidth);

/**
 * A tooltip on `children` (which takes a ref), while it's pointed at or focused from the keyboard: not when a menu it opened
 * closes and gives it focus back. Its portal's there only while it's open: a long chat has hundreds. `cut`: only while
 * `children`' words are cut short, to say them whole (a menu's long model name). `align`: "end", its right edge at
 * `children`' (over a row as wide as the sidebar, as All projects is). `offset`: how far from `children` (6; a menu's row's,
 * 6 from its menu's edge). `keyboardOnly`: the tab's × already names the action on hover. `held`: shown all the while it's
 * true, pointed at or not (a chat's branch's, while its menu's open: what picking one does, beside it).
 */
export function Tip({ label, side = "top", align = "center", cut = false, openOnClick = false, keyboardOnly = false, offset = 6, held = false, children }: { label: ReactNode; side?: "top" | "right" | "bottom" | "left"; align?: "start" | "center" | "end"; cut?: boolean; openOnClick?: boolean; keyboardOnly?: boolean; offset?: number; held?: boolean; children: ReactElement }) {
  const [pointed, setOpen] = useState(false);
  const open = pointed || held;
  // Radix types it a button; whatever it is, its words are measured.
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <Tooltip.Root open={open} onOpenChange={(next) => setOpen(next && (!cut || isCut(trigger.current)) && (!keyboardOnly || !!trigger.current?.matches(":focus-visible")))}>
      <Tooltip.Trigger
        ref={trigger}
        asChild
        onFocus={(event) => event.currentTarget.matches(":focus-visible") || event.preventDefault()}
        // Info buttons show the same hint immediately on click. Radix otherwise dismisses it on both press and click.
        onPointerDown={(event) => { if (openOnClick) event.preventDefault(); }}
        onClick={(event) => {
          if (!openOnClick) return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {children}
      </Tooltip.Trigger>
      {open && (
        <Tooltip.Portal>
          <TipContent className="tooltip" side={side} align={align} sideOffset={offset}>
            {label}
          </TipContent>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  );
}

/** The Escape a tooltip last took, by when it was pressed: Radix gives the key to what's in front, and nothing under it hears of it. */
const taken = { at: -1 };

/** Whether a tooltip took this key press (an Escape) for itself: what it's over (a menu) can then take it as its own. */
export const tipTook = (event: Event): boolean => event.timeStamp === taken.at;

/**
 * A tooltip's content, where it stays (usePopupBounds) read as it's shown: a hidden one reads nothing, so a long chat's
 * hundreds aren't all drawn again each time the browser comes beside it or goes.
 */
function TipContent({ ref, ...props }: ComponentProps<typeof Tooltip.Content>) {
  const bounds = usePopupBounds();
  return <Tooltip.Content ref={ref} {...props} {...bounds} onEscapeKeyDown={(event) => { taken.at = event.timeStamp; }} />;
}
