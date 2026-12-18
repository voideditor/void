"use client";

import { useEffect } from "react";
import SignIn from "../join/sign-in";
import styles from "../join/join.module.css";
import { returnAfterLogin, useAccount } from "../site-account";

export default function Login() {
  const account = useAccount();
  const signedIn = !!account?.user && !account.error;
  useEffect(() => {
    if (signedIn) returnAfterLogin();
  }, [signedIn]);

  if (!account || signedIn) return <p className={styles.text} role="status">Loading…</p>;
  return <SignIn title="Log in to Void" initialError={account.error} />;
}
