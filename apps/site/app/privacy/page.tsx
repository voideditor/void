import type { Metadata } from "next";
import styles from "../blogs/blog.module.css";

export const metadata: Metadata = {
  title: "Privacy | Void",
  robots: { index: false },
};

export default function PrivacyPage() {
  return (
    <main className={styles.shell}>
      <h1 className={styles.title}>Privacy</h1>
      <p className={styles.date}>Placeholder</p>
    </main>
  );
}
