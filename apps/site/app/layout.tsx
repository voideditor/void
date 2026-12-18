import type { Metadata } from "next";
import type { ReactNode } from "react";
import { downloadEmailEnabled } from "../lib/server/download-email";
import { latestFiles } from "../lib/github";
import { DownloadFiles } from "./downloads";
import { SiteAccount } from "./site-account";
import SiteFooter from "./site-footer";
import SiteHeader from "./site-header";
import "./globals.css";
import "./app-window.css";
import "./stars.css";
import "./worktree-race.css";

export const metadata: Metadata = {
  title: "Void",
  icons: { icon: { url: "/brand/favicon.png", type: "image/png", sizes: "1200x1200" } },
  description: "Void is an experimental AI coding tool.",
};

/** Every page: the site's header, the page, and the site's footer; Download, wherever it is, naming a file the latest release has. */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const files = await latestFiles();
  return (
    <html lang="en">
      <body>
        <SiteAccount>
          <DownloadFiles files={files} emailEnabled={downloadEmailEnabled()}>
            <SiteHeader />
            {children}
            <SiteFooter />
          </DownloadFiles>
        </SiteAccount>
      </body>
    </html>
  );
}
