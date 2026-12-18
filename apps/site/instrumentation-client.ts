import posthog from "posthog-js";

// PostHog (US Cloud), on the deployed site only: a pageview as each page opens (the blog's too, as Next.js moves between them),
// when it's left, and clicks; sent through the site's own /ingest (next.config.ts), so blockers that drop PostHog's own address
// let them through. The project's token is public: it's in every page that loads PostHog.
// Keep invite tokens, Google sign-in codes and team details out of page views, clicks and recordings.
const privatePage = (value: string) => value.includes("/join/") || value.includes("/billing") || value.includes("/login");
if (process.env.NODE_ENV === "production" && !privatePage(window.location.pathname)) {
  posthog.init("phc_o3UHwx4BQsSnYWnQiKaoynfBZaGtgAo448XjwxpuGWXh", {
    api_host: "/ingest",
    ui_host: "https://us.posthog.com",
    defaults: "2026-08-30",
    before_send: (event) => (event && privatePage(JSON.stringify(event)) ? null : event),
  });
}
