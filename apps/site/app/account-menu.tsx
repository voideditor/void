"use client";

import type { User } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import styles from "./account-menu.module.css";

export default function AccountMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const name: string | undefined = [user.user_metadata?.full_name, user.user_metadata?.name]
    .find(value => typeof value === "string" && value.trim())?.trim();
  const initial = Array.from(name || user.email || "V")[0].toUpperCase();

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function signOut() {
    setBusy(true);
    setFailed(false);
    try {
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
