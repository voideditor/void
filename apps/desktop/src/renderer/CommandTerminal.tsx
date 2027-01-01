import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useLayoutEffect, useRef } from "react";
import { platform } from "./api";
import { themeFromPage, TERMINAL_FONT } from "./TerminalView";
import { selectsAll } from "./textMenu";

interface Shown {
  term: Terminal;
  fit: FitAddon;
  /** What it's been given so far: its prompt line, then the output. */
  written: string;
}

/** How tall it grows with what it shows, past which it scrolls. */
const MAX_ROWS = 14;

/** As wide as its box, and as tall as what it shows (MAX_ROWS at most); not while it's hidden, with nothing to measure. */
function size({ term, fit }: Shown) {
  const cols = fit.proposeDimensions()?.cols;
  if (!cols || !term.element?.offsetParent) return;
  const buffer = term.buffer.active;
  const rows = Math.min(MAX_ROWS, buffer.baseY + buffer.cursorY + 1);
  if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
}

/**
 * A background command's terminal (docs/design.md, A run): its command after a prompt, then what it printed, as a terminal
 * shows it (its colors, its lines written over), only to read; in a box of its own, as tall as what it shows up to MAX_ROWS,
 * past which it scrolls, following what comes while it's at its end (its line atop the page says it's running).
 */
export function CommandTerminal({ command, output }: { command: string; output: string }) {
  const host = useRef<HTMLDivElement>(null);
  const shown = useRef<Shown | null>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new Terminal({ fontFamily: TERMINAL_FONT, fontSize: 12, rows: 1, scrollback: 5000, theme: themeFromPage("--bubble"), disableStdin: true, convertEol: true, cursorInactiveStyle: "none", rightClickSelectsWord: false });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    selectsAll(term);
    // Off a Mac, Ctrl+C copies what's selected: there's no shell here for it to stop, as xterm would have it do.
    term.attachCustomKeyEventHandler((e) => platform === "darwin" || !e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "c");
    const made: Shown = { term, fit, written: "" };
    shown.current = made;
    size(made);
    const observer = new ResizeObserver(() => size(made));
    observer.observe(el);
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const retheme = () => (term.options.theme = themeFromPage("--bubble"));
    dark.addEventListener("change", retheme);
    return () => {
      observer.disconnect();
      dark.removeEventListener("change", retheme);
      term.dispose();
      shown.current = null;
    };
  }, []);
  // What's new, written after what's there; what's there changed (its start cut, past what's kept), all again.
  useEffect(() => {
    const s = shown.current;
    if (!s) return;
    const text = `\x1b[2m$\x1b[0m ${command}\n${output}`;
    // Once it's written, as tall as it now needs.
    const sized = () => size(s);
    if (text.startsWith(s.written)) s.term.write(text.slice(s.written.length), sized);
    else {
      s.term.reset();
      s.term.write(text, sized);
    }
    s.written = text;
  }, [command, output]);
  // The box pads it: xterm measures its holder, padding and all.
  return (
    <div className="run-terminal">
      <div className="run-terminal-screen" ref={host} />
    </div>
  );
}
