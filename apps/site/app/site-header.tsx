"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { REPO } from "../lib/github";
import { clicked, useDownload } from "./downloads";

/** The site's pages in the header, each lit while it or a page under it is open. */
const PAGES = [
  { href: "/enterprise", label: "Enterprise" },
  { href: "/blogs", label: "Blog" },
];

/**
 * The site's header, on every page (layout.tsx), held at the top as the page scrolls, across the whole window: the cube and Void, home, as
 * voideditor.com has them; Enterprise and Blog; GitHub; and Download, the site's primary button in a link the header's full height, for
 * the visitor's platform (downloads.tsx), but not on a phone, which has no app.
 */
export default function SiteHeader() {
  const path = usePathname();
  const download = useDownload();
  return (
    <header className="site-header">
      <nav className="site-header-row" aria-label="Main">
        <Link className="site-lockup" href="/" aria-label="Void home">
          <img src="/brand/cube.png" alt="" width={24} height={27} />
          <span>Void</span>
        </Link>
        {PAGES.map(({ href, label }) => (
          <Link key={href} className="site-header-link" href={href} aria-current={path === href || path.startsWith(`${href}/`) ? "page" : undefined}>
            {label}
          </Link>
        ))}
        <a className="site-header-link site-header-github" href={REPO} onClick={() => clicked("github_clicked")}>
          GitHub
        </a>
        <a className="site-header-download" href={download.href} onClick={download.onClick}>
          <span className="button primary">Download</span>
        </a>
      </nav>
    </header>
  );
}
