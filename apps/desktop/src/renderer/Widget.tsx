import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { WIDGET_SCHEME } from "../shared/widget";
import "./Widget.css";

/** The app's colors and fonts a visual is given, as CSS variables of the same names, so it fits the app, light or dark. */
const TOKENS = ["bg", "sidebar", "bubble", "text", "muted", "faint", "border", "accent", "on-accent", "busy", "added", "removed", "danger", "ui-font"];

const dark = matchMedia("(prefers-color-scheme: dark)");
const onTheme = (change: () => void) => {
  dark.addEventListener("change", change);
  return () => dark.removeEventListener("change", change);
};

/** Inside someone else's task (RemoteTask), what's shown came from them: its visuals aren't drawn, as their scripts could open links in the app. */
export const Remote = createContext(false);

/**
 * A visual an agent drew (its show_widget tool): its HTML or SVG in a page of its own, from its own scheme (main's widget.ts),
 * with the app's colors and fonts (drawn again as the app goes light or dark), in a sandboxed frame as tall as what's in it. A
 * link clicked in it opens as one in the app does.
 */
export function Widget({ html }: { html: string }) {
  const remote = useContext(Remote);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  const theme = useSyncExternalStore(onTheme, () => dark.matches);
  const src = useMemo(() => {
    const root = getComputedStyle(document.documentElement);
    const tokens = TOKENS.map((name) => `--${name}: ${root.getPropertyValue(`--${name}`).trim()};`).join(" ");
    return `${WIDGET_SCHEME}://page/?${new URLSearchParams({ html, tokens, theme: theme ? "dark" : "light" })}`;
  }, [html, theme]);
  useEffect(() => {
    const onMessage = ({ source, data }: MessageEvent<unknown>) => {
      if (source !== frame.current?.contentWindow || typeof data !== "object" || data === null) return;
      if ("height" in data && typeof data.height === "number" && Number.isFinite(data.height)) setHeight(Math.ceil(data.height));
      // Only a web page's: the visual's own script can post any address (a file's, which would open as if the user had typed it).
      if ("link" in data && typeof data.link === "string" && /^https?:\/\//i.test(data.link)) {
        window.dispatchEvent(new CustomEvent("void:open-link", { detail: { url: data.link, outside: "outside" in data && data.outside === true } }));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  if (remote) return null;
  return <iframe ref={frame} className="widget" title="Visual" sandbox="allow-scripts" src={src} style={{ height }} />;
}
