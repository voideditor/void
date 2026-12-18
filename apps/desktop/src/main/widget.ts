import { protocol } from "electron";
import { WIDGET_SCHEME } from "../shared/widget";

const CDNS = "https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://esm.sh";

/**
 * What an agent's visual may do: run its own scripts and styles, load libraries from these CDNs and fonts from Google's, show
 * images; and reach nothing else (no fetches, frames, forms or plugins).
 */
const POLICY = [
  "default-src 'none'",
  `script-src 'unsafe-inline' ${CDNS}`,
  `style-src 'unsafe-inline' ${CDNS} https://fonts.googleapis.com`,
  `font-src data: ${CDNS} https://fonts.gstatic.com`,
  "img-src data: blob: https:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/** The scheme, standard and secure as a page's own origin is: before the app's ready. */
export function registerWidgetScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: WIDGET_SCHEME, privileges: { standard: true, secure: true } }]);
}

/**
 * Serves each visual's page from its address (see the renderer's Widget): its HTML or SVG, with the app's colors and fonts as
 * CSS variables. The page tells the app how tall it is, and which links in it are clicked, which open as the app's do.
 */
export function serveWidgets(): void {
  protocol.handle(WIDGET_SCHEME, (request) => {
    const params = new URL(request.url).searchParams;
    return new Response(page(params.get("html") ?? "", params.get("tokens") ?? ""), {
      headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": POLICY },
    });
  });
}

// Its script ahead of the visual itself, so what that has (an unclosed tag, say) can't swallow it.
const page = (html: string, tokens: string) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
:root { color-scheme: light dark; ${tokens.replace(/[<>]/g, "")} }
html, body { margin: 0; background: transparent; color: var(--text); font: 13px/1.5 var(--ui-font); }
a { color: var(--accent); }
</style>
<script>
(() => {
  const root = document.documentElement;
  const tell = () => parent.postMessage({ height: root.getBoundingClientRect().height }, "*");
  new ResizeObserver(tell).observe(root);
  addEventListener("load", tell);
  addEventListener("click", (event) => {
    const link = event.target instanceof Element && event.target.closest("a[href]");
    if (!link) return;
    event.preventDefault();
    if (/^https?:/i.test(link.href)) parent.postMessage({ link: link.href, outside: event.metaKey || event.ctrlKey }, "*");
  });
})();
</script>
</head>
<body>
${html}
</body>
</html>`;
