"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import AccountMenu from "./account-menu";
import CommunityLink from "./community-link";
import { useDownload } from "./downloads";
import { useAccount } from "./site-account";

/**
 * The header stays at the top of every page (layout.tsx). The cube and Void link home. Pricing, Enterprise and Blog
 * sit in the center. Download offers the build for the visitor's platform (downloads.tsx) and hides on phones.
 */
export default function SiteHeader() {
  const path = usePathname();
  const download = useDownload();
  const account = useAccount();
  const currentPage = (href: string) => (path === href || path.startsWith(`${href}/`)) ? "page" : undefined;
  return (
    <header className="site-header">
      <nav className="site-header-row" aria-label="Main">
        <Link className="site-lockup" href="/" aria-label="Void home">
          <img src="/brand/cube.png" alt="" width={24} height={27} />
          <span>Void</span>
        </Link>
        <div className="site-header-links">
          <Link className="site-header-link" href="/pricing" aria-current={currentPage("/pricing")}>
            Pricing
          </Link>
          <Link className="site-header-link" href="/enterprise" aria-current={currentPage("/enterprise")}>
            Enterprise
          </Link>
          <Link className="site-header-link" href="/blogs" aria-current={currentPage("/blogs")}>
            Blog
          </Link>
        </div>
        <div className="site-header-actions">
          <div className="site-header-social">
            <CommunityLink name="GitHub" iconOnly />
            <CommunityLink name="Discord" iconOnly />
          </div>
          <a className="button primary" href={download.href} onClick={download.onClick}>
            Download
          </a>
          {account?.user && <AccountMenu key={path + account.user.id} user={account.user} />}
        </div>
      </nav>
    </header>
  );
}
