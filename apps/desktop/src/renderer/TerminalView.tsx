import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useLayoutEffect, useRef } from "react";
import { api, on } from "./api";
import { provideFinder } from "./find/finder";
import { TERMINAL_MOST, terminalFinder } from "./find/terminal";
import { selectsAll } from "./textMenu";

interface Kept {
  term: Terminal;
  fit: FitAddon;
  /** Where it waits while it isn't shown. */
  spot: HTMLDivElement;
}

/**
 * Each worktree's terminal once it's first shown, kept while the app runs, following its shell: shown again, it's put back as it
 * was, rather than drawn again blank while its screen's read.
 */
const kept = new Map<string, Kept>();

/** A worktree's shell, which runs in the main process and keeps running when this view is closed: the view draws it and sends it keys. */
export function TerminalView({ cwd }: { cwd: string }) {
  const host = useRef<HTMLDivElement>(null);
  // Before the frame: a terminal shown again (its tab, or its chat) is drawn in the first frame it shows in, at its size here.
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const shown = keptTerminal(cwd, el);
    // Fitted once the commit's done, still before the frame: a column that opens with it is only sized by its group's layout
    // effects, after this one. Fitted now, it'd be fitted to a sliver first, and its shell's redraw for that would wipe its lines.
    queueMicrotask(() => fitTo(cwd, shown));
    const observer = new ResizeObserver(() => fitTo(cwd, shown));
    observer.observe(el);
    return () => {
      observer.disconnect();
      park(shown);
    };
  }, [cwd]);
  return <div className="terminal-view" ref={host} />;
}

/** The worktree's terminal, in `host`: the one kept, or a new one, which reads what the shell shows so far. */
function keptTerminal(cwd: string, host: HTMLElement): Kept {
  const found = kept.get(cwd);
  if (found?.term.element) {
    host.appendChild(found.term.element);
    return found;
  }
  // Its find's lights are decorations, which xterm still calls proposed.
  const term = new Terminal({ fontFamily: TERMINAL_FONT, fontSize: 12, cursorBlink: true, scrollback: 5000, theme: themeFromPage(), allowProposedApi: true, rightClickSelectsWord: false });
  // Follows the app between light and dark.
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => (term.options.theme = themeFromPage()));
  const fit = new FitAddon();
  term.loadAddon(fit);
  const search = new SearchAddon({ highlightLimit: TERMINAL_MOST });
  term.loadAddon(search);
  term.open(host);
  selectsAll(term);
  // ⌘F beside it finds in all it keeps (docs/design.md, Find).
  if (term.element) provideFinder(term.element, (found) => terminalFinder(term, search, found));
  const spot = document.createElement("div");
  spot.className = "terminal-parked";
  const made = { term, fit, spot };
  kept.set(cwd, made);
  // What the shell shows so far, then what follows: output that comes meanwhile is held back, and what the snapshot has skipped.
  let shown: number | null = null;
  const early: { data: string; seq: number }[] = [];
  on("terminal:data", (from, data, seq) => {
    if (from !== cwd) return;
    if (shown === null) early.push({ data, seq });
    else if (seq > shown) term.write(data);
  });
  on("terminal:exit", (from) => {
    if (from !== cwd) return;
    term.write("\r\n\x1b[2m[The shell exited. Type to start a new one.]\x1b[0m\r\n");
    // The next shell counts its output from 1 again.
    if (shown !== null) shown = 0;
  });
  void api.terminalOpen(cwd).then(({ screen, seq }) => {
    term.write(screen);
    for (const chunk of early) if (chunk.seq > seq) term.write(chunk.data);
    shown = seq;
    fitTo(cwd, made);
  });
  term.onData((data) => void api.terminalInput(cwd, data));
  return made;
}

/**
 * A terminal no longer shown, out of the way where xterm still draws it: in the window, at its size, unseen. One out of the
 * window's view it stops drawing, and draws a frame late once shown again, as it was until then.
 */
function park({ term, spot }: Kept) {
  const element = term.element;
  if (!element) return;
  const { width, height } = element.getBoundingClientRect();
  spot.style.width = `${width}px`;
  spot.style.height = `${height}px`;
  if (!spot.isConnected) document.body.appendChild(spot);
  spot.appendChild(element);
}

/** Fits the terminal to its view, and the shell to it; not while it's hidden or put away, with nothing to measure. */
function fitTo(cwd: string, { term, fit }: Kept) {
  if (!term.element?.parentElement?.offsetParent) return;
  fit.fit();
  void api.terminalResize(cwd, term.cols, term.rows);
}

/** A terminal's font: the system's monospace. */
export const TERMINAL_FONT = "ui-monospace, SFMono-Regular, Menlo, monospace";

/** A terminal's colors, from the page's, on `background` (the page's, or a box's); its scrollbar, as the page's are. */
export function themeFromPage(background = "--bg") {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(name).trim();
  return {
    background: color(background),
    foreground: color("--text"),
    cursor: color("--text"),
    cursorAccent: color("--bg"),
    selectionBackground: color("--selected"),
    scrollbarSliderBackground: color("--scrollbar"),
    scrollbarSliderHoverBackground: color("--scrollbar-hover"),
    scrollbarSliderActiveBackground: color("--scrollbar-hover"),
  };
}
