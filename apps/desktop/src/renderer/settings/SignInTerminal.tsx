import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useLayoutEffect, useRef } from "react";
import { api, on } from "../api";
import { themeFromPage, TERMINAL_FONT } from "../TerminalView";
import { selectsAll } from "../textMenu";

/** Its rows (the main process starts it with as many: signInTerminal.ts). */
const ROWS = 12;

/** What the sign-in's terminal has shown so far, from its first word: for the terminal drawn a moment after it starts. */
let shownSoFar = "";
on("provider:sign-in", (_id, way) => {
  if (way === "terminal") shownSoFar = "";
});
on("provider:sign-in-data", (data) => void (shownSoFar += data));

/**
 * A coding agent's sign-in run in a terminal (docs/design.md, Settings): a run's terminal box (A run), ROWS tall, as wide as
 * the form; what it shows, and typed in, focused as it comes.
 */
export function SignInTerminal() {
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new Terminal({ fontFamily: TERMINAL_FONT, fontSize: 12, rows: ROWS, cursorBlink: true, scrollback: 1000, rightClickSelectsWord: false, theme: themeFromPage("--bubble") });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    selectsAll(term);
    const size = () => {
      const cols = fit.proposeDimensions()?.cols;
      if (!cols || cols === term.cols) return;
      term.resize(cols, ROWS);
      void api.providerSignInResize(cols, ROWS);
    };
    size();
    term.write(shownSoFar);
    term.focus();
    const off = on("provider:sign-in-data", (data) => term.write(data));
    const typed = term.onData((data) => void api.providerSignInInput(data));
    const observer = new ResizeObserver(size);
    observer.observe(el);
    const dark = window.matchMedia("(prefers-color-scheme: dark)");
    const retheme = () => (term.options.theme = themeFromPage("--bubble"));
    dark.addEventListener("change", retheme);
    return () => {
      off();
      typed.dispose();
      observer.disconnect();
      dark.removeEventListener("change", retheme);
      term.dispose();
    };
  }, []);
  // The box pads it: xterm measures its holder, padding and all.
  return (
    <div className="run-terminal">
      <div className="run-terminal-screen" ref={host} />
    </div>
  );
}
