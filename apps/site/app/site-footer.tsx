"use client";

import Link from "next/link";
import { REPO } from "../lib/github";
import { clicked } from "./downloads";
import Stardust from "./mark";

/**
 * The site's footer, on every page (layout.tsx): the Void cube (mark.tsx), which turns to stardust, dissolves into a galaxy
 * and back two seconds after it's come into view, and when pressed; the site's links, in two; and the copyright, very small, at the bottom right.
 */
export default function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="site-column">
        <div className="site-footer-main">
          <Stardust />
          <nav className="site-footer-nav" aria-label="Footer">
            <div>
              <h2>Product</h2>
              <ul>
                <li>
                  <a href="#top">Download</a>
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
                  <a href={REPO} target="_blank" rel="noopener noreferrer" onClick={() => clicked("github_clicked")}>
                    GitHub
                  </a>
                </li>
                <li>
                  <Link href="/enterprise#contact">Contact</Link>
                </li>
              </ul>
            </div>
          </nav>
        </div>
        <p className="site-footer-legal">© Glass Devtools, Inc.</p>
      </div>
    </footer>
  );
}
