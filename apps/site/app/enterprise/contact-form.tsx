"use client";

import { useState, type FormEvent } from "react";
import { LuCircleCheck } from "react-icons/lu";
import styles from "./enterprise.module.css";

const FAILED = "Something went wrong: try again.";

/**
 * The enterprise page's contact form: their name, work email and role, and why they're interested if they say. It's kept in
 * Supabase through send_enterprise_inquiry() (supabase/migrations/20261211000000_enterprise_inquiries.sql), which anyone can
 * call but nobody can read back through the Data API. Sent, the form gives way to their thanks.
 */
export default function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function send(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { supabase } = await import("../../lib/supabase");
      const { error } = await supabase().rpc("send_enterprise_inquiry", { name, email, role, reason });
      // Show the function’s validation, payload and rate limit messages.
      if (error) setError(["22023", "PT413", "PT429"].includes(error.code) ? error.message : FAILED);
      else setSent(true);
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }

  if (sent)
    return (
      <div className={styles.sent} role="status">
        <LuCircleCheck aria-hidden="true" />
        <h3>Thanks, {name.trim().split(/\s+/)[0]}</h3>
        <p>
          We’ll be in touch at <strong>{email.trim()}</strong>.
        </p>
      </div>
    );

  return (
    <form className={styles.form} onSubmit={send}>
      <label className={styles.field}>
        <span className={styles.label}>Name</span>
        <input className={styles.input} autoComplete="name" required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>Work email</span>
        <input
          className={styles.input}
          type="email"
          autoComplete="email"
          required
          maxLength={320}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>Role</span>
        <input
          className={styles.input}
          autoComplete="organization-title"
          placeholder="Head of Engineering"
          required
          maxLength={200}
          value={role}
          onChange={(event) => setRole(event.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.label}>
          Why are you interested? <span className={styles.optional}>Optional</span>
        </span>
        <textarea className={styles.input} rows={4} maxLength={5000} value={reason} onChange={(event) => setReason(event.target.value)} />
      </label>
      <button className={`button primary ${styles.submit}`} disabled={busy}>
        {busy ? "Sending…" : "Get in touch"}
      </button>
      {error && <p className={styles.error}>{error}</p>}
    </form>
  );
}
