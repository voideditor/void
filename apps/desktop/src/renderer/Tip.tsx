import { Tooltip } from "radix-ui";
import { useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { usePopupBounds } from "./popups";

/** Its words cut short (an ellipsis), its own or its label's. */
const isCut = (el: HTMLElement | null) => !!el && [el, ...el.querySelectorAll<HTMLElement>(".label")].some((e) => e.scrollWidth > e.clientWidth);

/**
 * A tooltip on `children` (which takes a ref), while it's pointed at or focused from the keyboard: not when a menu it opened
 * closes and gives it focus back. Its portal's there only while it's open: a long chat has hundreds. `cut`: only while
 * `children`' words are cut short, to say them whole (a menu's long model name). `align`: "end", its right edge at
 * `children`' (over a row as wide as the sidebar, as Projects is). `offset`: how far from `children` (6; a menu's row's,
 * 6 from its menu's edge), measured on open if a function. `keyboardOnly`: the tab's × already names the action on hover.
 */
export function Tip({ label, side = "top", align = "center", cut = false, openOnClick = false, keyboardOnly = false, offset = 6, children }: { label: ReactNode; side?: "top" | "right" | "bottom" | "left"; align?: "start" | "center" | "end"; cut?: boolean; openOnClick?: boolean; keyboardOnly?: boolean; offset?: number | ((trigger: HTMLElement) => number); children: ReactElement }) {
  const [gap, setGap] = useState<number | null>(null);
  // Radix types it a button; whatever it is, its words are measured.
  const trigger = useRef<HTMLButtonElement>(null);
  const setOpen = (open: boolean) => {
    const el = trigger.current;
    if (!open || !el) return setGap(null);
    setGap(typeof offset === "function" ? offset(el) : offset);
  };
  return (
    <Tooltip.Root open={gap !== null} onOpenChange={(next) => setOpen(next && (!cut || isCut(trigger.current)) && (!keyboardOnly || !!trigger.current?.matches(":focus-visible")))}>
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
      {gap !== null && (
        <Tooltip.Portal>
          <TipContent className="tooltip" side={side} align={align} sideOffset={gap}>
            {label}
          </TipContent>
        </Tooltip.Portal>
      )}
    </Tooltip.Root>
  );
}

/**
 * A tooltip's content, where it stays (usePopupBounds) read as it's shown: a hidden one reads nothing, so a long chat's
 * hundreds aren't all drawn again each time the browser comes beside it or goes.
 */
function TipContent({ ref, ...props }: ComponentProps<typeof Tooltip.Content>) {
  const bounds = usePopupBounds();
  return <Tooltip.Content ref={ref} {...props} {...bounds} />;
}
