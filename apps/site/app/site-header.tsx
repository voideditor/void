"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { REPO } from "../lib/github";
import { clicked, useDownload } from "./downloads";

/**
 * The site's header, on every page (layout.tsx), held at the top as the page scrolls, across the whole window: the cube and Void, home, as
 * voideditor.com has them; Enterprise, GitHub and Blog; and Download, the site's primary button, for the visitor's platform
 * (downloads.tsx), but not on a phone, which has no app.
 */
export default function SiteHeader() {
  const path = usePathname();
  const download = useDownload();
  const currentPage = (href: string) => (path === href || path.startsWith(`${href}/`)) ? "page" : undefined;
  return (
    <header className="site-header">
      <nav className="site-header-row" aria-label="Main">
        <Link className="site-lockup" href="/" aria-label="Void home">
          <img src="/brand/cube.png" alt="" width={24} height={27} />
          <span>Void</span>
        </Link>
        <div className="site-header-links">
          <Link className="site-header-link" href="/enterprise" aria-current={currentPage("/enterprise")}>
            Enterprise
          </Link>
          <a className="site-header-link site-header-github" href={REPO} target="_blank" rel="noopener noreferrer" onClick={() => clicked("github_clicked")}>
            GitHub
          </a>
          <Link className="site-header-link" href="/blogs" aria-current={currentPage("/blogs")}>
            Blog
          </Link>
        </div>
        <a className="button primary" href={download.href} onClick={download.onClick}>
          Download
        </a>
      </nav>
    </header>
  );
}
