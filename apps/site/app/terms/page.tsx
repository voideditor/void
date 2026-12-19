import type { Metadata } from "next";
import styles from "../blogs/blog.module.css";

export const metadata: Metadata = {
  title: "Terms | Void",
  robots: { index: false },
};

export default function TermsPage() {
  return (
    <main className={styles.shell}>
      <h1 className={styles.title}>Terms</h1>
      <p className={styles.date}>Placeholder</p>
    </main>
  );
}
