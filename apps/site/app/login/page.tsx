import type { Metadata } from "next";
import styles from "../join/join.module.css";
import Login from "./login";

export const metadata: Metadata = {
  title: "Log in · Void",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function LoginPage() {
  return (
    <main className={styles.page}>
      <div className={styles.column}><Login /></div>
    </main>
  );
}
