"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { FiMenu, FiX } from "react-icons/fi";
import AccountMenu from "./account-menu";
import styles from "./account-menu.module.css";
import CommunityLink from "./community-link";
import { useDownload } from "./downloads";
import { useAccount } from "./site-account";
import { useHeaderMenu } from "./use-header-menu";

const pages = [
  { href: "/pricing", label: "Pricing" },
  { href: "/enterprise", label: "Enterprise" },
  { href: "/blogs", label: "Blog" },
];

function PageLinks({ close }: { close?: () => void }) {
  const path = usePathname();
  return pages.map(({ href, label }) => (
    <Link key={href} href={href} onClick={close}
      aria-current={path === href || path.startsWith(`${href}/`) ? "page" : undefined}>
      {label}
    </Link>
  ));
}

function MobileMenu() {
  const { open, setOpen, root, trigger } = useHeaderMenu(true);
  const Icon = open ? FiX : FiMenu;
  return (
    <div ref={root} className="site-mobile-menu">
      <button type="button" ref={trigger} aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open} aria-controls={open ? "mobile-pages" : undefined} onClick={() => setOpen(!open)}>
        <Icon aria-hidden="true" />
      </button>
      {open && (
        <div className={`${styles.panel} ${styles.pages}`} id="mobile-pages">
          <PageLinks close={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/**
 * The header stays at the top of every page (layout.tsx). The cube and Void link home. Pricing, Enterprise and Blog
 * move into a menu on narrow screens. Download offers the build for the visitor's platform and hides on phones.
 */
export default function SiteHeader() {
  const path = usePathname();
  const download = useDownload();
  const account = useAccount();
  return (
    <header className="site-header">
      <nav className="site-header-row" aria-label="Main">
        <Link className="site-lockup" href="/" aria-label="Void home">
          <img src="/brand/cube.png" alt="" width={24} height={27} />
          <span>Void</span>
        </Link>
        <div className="site-header-links">
          <PageLinks />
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
          <MobileMenu key={path} />
        </div>
      </nav>
    </header>
  );
}
