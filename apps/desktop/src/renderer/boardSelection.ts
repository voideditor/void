import { useEffect, useState, type MouseEvent } from "react";

const none: { selected: ReadonlySet<string>; anchor: string | null } = { selected: new Set(), anchor: null };

/**
 * The board's picked sessions: ⌘ clicking a row picks it or lets it go; ⇧ picks all from the last picked. Esc, or a click on the board, lets them all go. Picked, they're what
 * right-clicking one of them acts on, all at once.
 */
export function useSelection() {
  const [{ selected, anchor }, setSelection] = useState(none);
  useEffect(() => {
    if (selected.size === 0) return;
    const letGo = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && setSelection(none);
    window.addEventListener("keydown", letGo);
    return () => window.removeEventListener("keydown", letGo);
  }, [selected]);

  const toggle = (key: string) =>
    setSelection(({ selected: was, anchor: from }) => {
      const next = new Set(was);
      if (!next.delete(key)) return { selected: next.add(key), anchor: key };
      // Letting the anchor go leaves the last pick the anchor, or none.
      return { selected: next, anchor: from === key ? ([...next].at(-1) ?? null) : from };
    });

  /** A row clicked (`keys`, the board's rows in order): with ⌘ or ⇧, picked or let go (true); else nothing's picked any more (and it opens). */
  const pick = (keys: string[], key: string, e: MouseEvent): boolean => {
    if (e.metaKey || e.ctrlKey) {
      toggle(key);
      return true;
    }
    if (e.shiftKey) {
      const to = keys.indexOf(key);
      const from = anchor === null ? -1 : keys.indexOf(anchor);
      const start = from === -1 ? to : from;
      // The range from the anchor, in place of what was picked: a ⇧-click inside it narrows it (as Finder's and Linear's).
      setSelection({ selected: new Set(keys.slice(Math.min(start, to), Math.max(start, to) + 1)), anchor: from === -1 ? key : anchor });
      return true;
    }
    if (selected.size > 0) setSelection(none);
    return false;
  };

  return { selected, toggle, pick, letGo: () => setSelection(none) };
}

export type Selection = ReturnType<typeof useSelection>;
