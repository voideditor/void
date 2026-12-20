"use client";

import type { User } from "@supabase/supabase-js";
import { useState } from "react";
import styles from "./account-menu.module.css";
import { useHeaderMenu } from "./use-header-menu";

export default function AccountMenu({ user }: { user: User }) {
  const { open, setOpen, root, trigger } = useHeaderMenu();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const name: string | undefined = [user.user_metadata?.full_name, user.user_metadata?.name]
    .find(value => typeof value === "string" && value.trim())?.trim();
  const initial = Array.from(name || user.email || "V")[0].toUpperCase();

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
      const { supabase } = await import("../lib/supabase");
      const { error } = await supabase().auth.signOut({ scope: "local" });
      if (error) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div ref={root} className={`${styles.account} ph-no-capture`}>
      <button type="button" ref={trigger} className={styles.avatar} aria-label="Account"
        aria-expanded={open} aria-controls={open ? "account-panel" : undefined} onClick={() => setOpen(!open)}>
        {initial}
      </button>
      {open && (
        <div className={styles.panel} id="account-panel">
          <div className={styles.identity}>
            {name && <strong><bdi>{name}</bdi></strong>}
            {user.email && <bdi>{user.email}</bdi>}
          </div>
          <a href="/billing">Manage billing</a>
          <button type="button" onClick={signOut} disabled={busy}>Sign out</button>
          {failed && <p role="alert">Couldn’t sign out. Try again.</p>}
        </div>
      )}
    </div>
  );
}
