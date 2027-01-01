import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useLayoutEffect, useRef } from "react";
import { themeFromPage, TERMINAL_FONT } from "./TerminalView";
import { terminalText } from "./textMenu";

interface Shown {
  term: Terminal;
  fit: FitAddon;
  /** What it's been given so far: its prompt line's command (null, nothing yet), then the output. */
  command: string | null;
  output: string;
}

/** How tall it grows with what it shows, past which it scrolls. */
const MAX_ROWS = 14;

/** As wide as its box, and as tall as what it shows (MAX_ROWS at most); not while it's hidden, with nothing to measure. */
function size({ term, fit }: Shown) {
  const cols = fit.proposeDimensions()?.cols;
  if (!cols || !term.element?.offsetParent) return;
  const buffer = term.buffer.active;
  const rows = Math.min(MAX_ROWS, buffer.baseY + buffer.cursorY + 1);
  if (cols === term.cols && rows === term.rows) return;
  const was = cols === term.cols ? term.getSelectionPosition() : undefined;
  term.resize(cols, rows);
  // Taller by a line, what's selected stays so: xterm lets go of it.
  if (was) term.select(was.start.x, was.start.y, (was.end.y - was.start.y) * cols + was.end.x - was.start.x);
}

/**
 * How much of `now` was there in `was`, at its end: all of `was`, more printed after it; or, past what's kept (its last 200,000
 * characters, main/tasks.ts), what's left of it, its start cut. Null if it's another text (a secret in it hidden since), or
 * most of it is new. By Knuth, Morris and Pratt's search: in one pass, however much it repeats itself.
 */
function kept(was: string, now: string): number | null {
  if (now.startsWith(was)) return was.length;
  const back = new Int32Array(now.length);
  /** One more character, after `n` that matched: how many do now. */
  const next = (n: number, char: number) => {
    let matched = n;
    while (matched > 0 && (matched === now.length || now.charCodeAt(matched) !== char)) matched = back[matched - 1] ?? 0;
    return now.charCodeAt(matched) === char ? matched + 1 : matched;
  };
  for (let i = 1, n = 0; i < now.length; i++) back[i] = n = next(n, now.charCodeAt(i));
  let n = 0;
  for (let i = 0; i < was.length; i++) n = next(n, was.charCodeAt(i));
  return n > now.length / 2 ? n : null;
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
    const term = new Terminal({ fontFamily: TERMINAL_FONT, fontSize: 12, rows: 1, scrollback: 5000, theme: themeFromPage("--bubble"), disableStdin: true, convertEol: true, cursorInactiveStyle: "none" });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    terminalText(term);
    // A command that shows the cursor again as it ends (a spinner's) doesn't here.
    term.parser.registerCsiHandler({ prefix: "?", final: "h" }, (modes) => modes.length === 1 && modes[0] === 25);
    const made: Shown = { term, fit, command: null, output: "" };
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
  // What's new, written after what's there, whatever's selected or scrolled to left so; what's there changed, all again.
  useEffect(() => {
    const s = shown.current;
    if (!s) return;
    // Once it's written, as tall as it now needs.
    const sized = () => size(s);
    const had = s.command === command ? kept(s.output, output) : null;
    if (had === null) {
      s.term.reset();
      // No cursor: nothing's typed there.
      s.term.write(`\x1b[?25l\x1b[2m$\x1b[0m ${command}\n${output}`, sized);
    } else s.term.write(output.slice(had), sized);
    s.command = command;
    s.output = output;
  }, [command, output]);
  // The box pads it: xterm measures its holder, padding and all.
  return (
    <div className="run-terminal">
      <div className="run-terminal-screen" ref={host} />
    </div>
  );
}
