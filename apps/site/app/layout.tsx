import type { Metadata } from "next";
import type { ReactNode } from "react";
import { latestFiles } from "../lib/github";
import { DownloadFiles } from "./downloads";
import GoogleAnalytics from "./google-analytics";
import { SiteAccount } from "./site-account";
import SiteFooter from "./site-footer";
import SiteHeader from "./site-header";
import "./globals.css";

export const metadata: Metadata = {
  title: "Void",
  icons: { icon: { url: "/brand/void-icon-64.png", type: "image/png", sizes: "64x64" } },
  description: "Void is an experimental AI coding tool.",
};

/** The shared header and pages use the latest release files. The footer's Download button scrolls back to the top. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const files = await latestFiles();
  return (
    <html lang="en">
      <body>
        <SiteAccount>
          <DownloadFiles files={files}>
            <SiteHeader />
            {children}
            <SiteFooter />
          </DownloadFiles>
        </SiteAccount>
        <GoogleAnalytics />
      </body>
    </html>
  );
}
