import type { ReactNode } from "react";
import styles from "./blog.module.css";

/** The blog's pages, in its column, between the site's header and footer (layout.tsx). */
export default function BlogLayout({ children }: { children: ReactNode }) {
  return <main className={styles.shell}>{children}</main>;
}
