"use client";

import Link from "next/link";
import CommunityLink from "./community-link";
import Stardust from "./mark";

function scrollToTop() {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reducedMotion ? "instant" : "smooth" });
}

export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-column">
        <div className="site-footer-main">
          <div className="site-footer-brand">
            <Stardust />
            <p className="site-footer-legal">© Glass Devtools, Inc.</p>
          </div>
          <nav className="site-footer-nav" aria-label="Footer">
            <div>
              <h2>Product</h2>
              <ul>
                <li>
                  <button type="button" className="site-footer-download" onClick={scrollToTop}>
                    Download
                  </button>
                </li>
                <li>
                  <Link href="/pricing">Pricing</Link>
                </li>
                <li>
                  <Link href="/enterprise">Enterprise</Link>
                </li>
                <li>
                  <a href="https://legacy.voideditor.com" target="_blank" rel="noopener noreferrer">
                    Legacy
                  </a>
                </li>
              </ul>
            </div>
            <div>
              <h2>Resources</h2>
              <ul>
                <li>
                  <Link href="/blogs">Blog</Link>
                </li>
                <li>
                  <CommunityLink name="GitHub" />
                </li>
              </ul>
            </div>
            <div>
              <h2>Support</h2>
              <ul>
                <li>
                  <CommunityLink name="Discord" />
                </li>
                <li>
                  <Link href="/privacy">Privacy</Link>
                </li>
                <li>
                  <Link href="/terms">Terms</Link>
                </li>
                <li>
                  <a href="mailto:support@voideditor.com">Contact</a>
                </li>
              </ul>
            </div>
          </nav>
        </div>
      </div>
    </footer>
  );
}
