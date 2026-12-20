import type { PostHog } from "posthog-js";

// Keep invite tokens, Google sign-in codes and team details out of analytics, including during navigation.
const privatePage = (value: string) => value.includes("/join/") || value.includes("/billing") || value.includes("/login");
let loading: Promise<PostHog | undefined> | undefined;

export function analytics() {
  if (process.env.NODE_ENV !== "production" || privatePage(window.location.pathname)) return;
  loading ??= import("posthog-js").then(({ default: posthog }) => {
    if (privatePage(window.location.pathname)) return;
    posthog.init("phc_o3UHwx4BQsSnYWnQiKaoynfBZaGtgAo448XjwxpuGWXh", {
      api_host: "/ingest",
      ui_host: "https://us.posthog.com",
      defaults: "2026-08-30",
      before_send: (event) => (event && privatePage(JSON.stringify(event)) ? null : event),
    });
    return posthog;
  }).catch(() => undefined);
  return loading;
}
