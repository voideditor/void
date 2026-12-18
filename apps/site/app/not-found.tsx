import type { Metadata } from "next";
import Link from "next/link";
import styles from "./not-found.module.css";

export const metadata: Metadata = {
  title: "Page not found | Void",
};

/**
 * A page that isn't there (an address no page has, or a post that isn't the blog's), in the site's colors between its header
 * and footer (layout.tsx), rather than Next.js's own, which is white in a light-mode browser.
 */
export default function NotFound() {
  return (
    <main className={styles.page}>
      <p className={styles.code}>404</p>
      <h1 className={styles.title}>Page not found</h1>
      <p className={styles.text}>There’s nothing at this address.</p>
      <Link className={`button ${styles.home}`} href="/">
        Back to the home page
      </Link>
    </main>
  );
}
