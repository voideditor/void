import type { SearchAddon } from "@xterm/addon-search";
import type { Terminal } from "@xterm/xterm";
import type { Found } from "../../shared/find";
import { patternOf } from "./dom";
import type { Finder } from "./finder";

// A terminal's find (docs/design.md, Find): in all it keeps (its scrollback too), by xterm's search, which keeps up as it prints.

/** A color as xterm's lights take one (#RRGGBB, nothing see-through): `color` over `under`, as the page draws it. */
function opaque(color: string, under: string): string {
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
  const paint = canvas.getContext("2d", { willReadFrequently: true });
  if (!paint) return under;
  paint.fillStyle = under;
  paint.fillRect(0, 0, 1, 1);
  paint.fillStyle = color;
  paint.fillRect(0, 0, 1, 1);
  return `#${Array.from(paint.getImageData(0, 0, 1, 1).data.slice(0, 3), (v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** The page's find colors (--find, --find-current) on the terminal's background, as of now (light or dark). */
function lights(term: Terminal) {
  const css = getComputedStyle(document.documentElement);
  const under = term.options.theme?.background ?? css.getPropertyValue("--bg").trim();
  const match = opaque(css.getPropertyValue("--find").trim(), under);
  const current = opaque(css.getPropertyValue("--find-current").trim(), under);
  return { matchBackground: match, matchOverviewRuler: match, activeMatchBackground: current, activeMatchColorOverviewRuler: current };
}

/** At most this many matches lit in a terminal (each a decoration of its own): past it, none's picked, its count "1000+". */
export const TERMINAL_MOST = 1000;

/** Finds in a terminal, `term`, by its search (`search`): every match lit, the one picked over them, scrolled to. */
export function terminalFinder(term: Terminal, search: SearchAddon, found: (found: Found) => void): Finder {
  let query = "";
  const options = () => ({ regex: true, caseSensitive: false, decorations: lights(term) });
  const heard = search.onDidChangeResults(({ resultIndex, resultCount }) => found({ index: resultIndex, count: Math.min(resultCount, TERMINAL_MOST), more: resultIndex < 0 || resultCount > TERMINAL_MOST }));
  const clear = () => {
    search.clearDecorations();
    term.clearSelection();
  };
  return {
    // Shown again (from a number): its lights and the match picked are where they were left, kept up as it printed meanwhile.
    search: (next, from) => {
      query = next;
      if (typeof from === "number") return;
      if (query.trim()) search.findNext(patternOf(query), { ...options(), incremental: true });
      else {
        clear();
        found({ index: 0, count: 0, more: false });
      }
    },
    step: (forward) => {
      if (!query.trim()) return;
      if (forward) search.findNext(patternOf(query), options());
      else search.findPrevious(patternOf(query), options());
    },
    // Its search finds again as the terminal prints (200ms after), the match picked staying picked.
    refresh: () => {},
    stop: (keep) => {
      heard.dispose();
      if (!keep) clear();
    },
  };
}
