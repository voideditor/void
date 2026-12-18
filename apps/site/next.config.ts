import type { NextConfig } from "next";

const config: NextConfig = {
  // PostHog's, through the site (instrumentation-client.ts): its scripts, then its API.
  async rewrites() {
    return [
      { source: "/ingest/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/array/:path*", destination: "https://us-assets.i.posthog.com/array/:path*" },
      { source: "/ingest/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
  // PostHog's API paths end in a slash, which Next.js would otherwise redirect away.
  skipTrailingSlashRedirect: true,
  // No Next.js badge in the corner while developing: it sat over the footer's copyright on any screen narrower than the column.
  devIndicators: false,
};

export default config;
