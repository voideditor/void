import { siteUrl } from "./site-url";

const disabled = "ga-disable-G-WZTTVZC23S";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    [disabled]?: boolean;
  }
}

// Only pages intended for public visits. In particular, never send login, invite or billing URLs.
const publicPage = (path: string) => /^\/(?:pricing|enterprise|privacy|terms|blogs(?:\/[a-z0-9-]+)?)?$/.test(path);
let started = false;
let previous: string | undefined;

// The container already targets Void Website. Keep Enhanced Measurement off so only we count Next navigations.
export function googlePageView() {
  if (process.env.NODE_ENV !== "production" || window.location.origin !== siteUrl) return false;
  const path = window.location.pathname;
  if (!publicPage(path)) {
    if (started) window[disabled] = true;
    previous = undefined;
    return false;
  }
  if (started && !previous) delete window[disabled];
  if (window[disabled]) return false;

  const location = siteUrl + path;
  if (previous === location) return true;
  const referrer = previous ?? (!started && document.referrer ? new URL(document.referrer).origin : "");
  // Queue Google's command format before the deferred script loads. Never pass query strings or fragments.
  window.gtag ??= function () { (window.dataLayer ??= []).push(arguments); };
  const { gtag } = window;
  gtag("set", { page_location: location, page_referrer: referrer });
  if (!started) {
    gtag("set", { send_page_view: false, allow_google_signals: false, allow_ad_personalization_signals: false });
    gtag("js", new Date());
    started = true;
  }
  gtag("event", "page_view", { page_title: document.title });
  previous = location;
  return true;
}

export function googleClick(event: "download_clicked" | "github_clicked") {
  if (previous === siteUrl + window.location.pathname && !window[disabled]) window.gtag?.("event", event);
}
