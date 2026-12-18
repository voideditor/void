"use client";

import { rememberPage, useAccount } from "../site-account";
import styles from "./pricing.module.css";

export default function LoginLink() {
  const account = useAccount();
  if (!account || account.user || account.desktop) return null;
  return (
    <a className={`button ${styles.login}`} href="/login" onClick={rememberPage}>
      Log in
    </a>
  );
}
