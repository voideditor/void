import { useEffect, useEffectEvent, useLayoutEffect, type RefObject } from "react";

/** Measures words in a field's font, on one line. */
const ruler = document.createElement("canvas").getContext("2d");

function widthOf(text: string, field: HTMLElement): number {
  if (!ruler) return 0;
  const style = getComputedStyle(field);
  ruler.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return ruler.measureText(text).width;
}

/**
 * Whether an input box's words need more than the one line beside its buttons (docs/design.md, The board's box; every
 * box's, a chat's as the board's: Composer's): a line break in them, or wider than the room left of the buttons. Then its words take the box's whole width and its buttons a
 * row of their own under them (the user's call, Dec 18: "if its multiline, there should be a footer row with all those
 * buttons so they dont take up right whitespace"). Measured against the room beside the buttons however the box is laid
 * out now, so it never flips back and forth at the edge; again as the box or its buttons change width (Just me on or off).
 * Its form (`area`) has .stacked then, set before it's painted (a ResizeObserver's callback comes before the paint).
 */
export function useStacked(area: RefObject<HTMLElement | null>, text: string): void {
  const measure = useEffectEvent(() => {
    const wrap = area.current;
    const box = wrap?.querySelector<HTMLElement>(".composer-box");
    const field = box?.querySelector<HTMLTextAreaElement>(":scope > textarea");
    const buttons = box?.querySelector<HTMLElement>(":scope > .composer-actions");
    if (!wrap || !box || !field || !buttons) return;
    const pad = getComputedStyle(box);
    const inside = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
    // Less the buttons, the gap before them, a scrollbar's room (kept, shown or not) and the caret's.
    // Its + too, before the words on their line (Composer's AddFiles), with its margins.
    const add = box.querySelector<HTMLElement>(":scope > .composer-add");
    const plus = add ? add.offsetWidth + parseFloat(getComputedStyle(add).marginLeft) + parseFloat(getComputedStyle(add).marginRight) : 0;
    const room = inside - plus - buttons.offsetWidth - parseFloat(getComputedStyle(buttons).marginLeft) - (field.offsetWidth - field.clientWidth) - 2;
    wrap.classList.toggle("stacked", text.includes("\n") || widthOf(text, field) > room);
  });
  useLayoutEffect(() => measure(), [text]);
  useEffect(() => {
    const box = area.current?.querySelector(".composer-box");
    const buttons = box?.querySelector(":scope > .composer-actions");
    if (!box || !buttons) return;
    const watch = new ResizeObserver(() => measure());
    watch.observe(box);
    watch.observe(buttons);
    return () => watch.disconnect();
  }, [area]);
}
