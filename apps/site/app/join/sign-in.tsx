"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { FaGoogle } from "react-icons/fa";
import { supabase } from "../../lib/supabase";
import styles from "./join.module.css";

type Stage = { name: "sign in"; signUp: boolean } | { name: "confirm"; email: string };

/** Supabase's errors, as the app says them (apps/desktop/src/main/account.ts). */
export function said(error: unknown): string {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  const known: Record<string, string> = {
    invalid_credentials: "Wrong email or password.",
    user_already_exists: "There’s already an account with that email. Log in instead.",
    otp_expired: "That code is wrong or has expired.",
    over_email_send_rate_limit: "Email limit reached. Wait at least a minute before trying again. If the hourly limit is full, try later.",
    over_request_rate_limit: "Too many sign-in requests. Wait a few minutes and try again.",
    email_address_invalid: "That isn’t an email address.",
  };
  return (code && known[code]) || message || "Something went wrong. Try again.";
}

type Props = {
  title: ReactNode;
  detail?: string;
  desktopHref?: string;
  initialError?: string | null;
};

/** SiteAccount updates the header and the current page together when sign-in succeeds. */
export default function SignIn({ title, detail, desktopHref, initialError }: Props) {
  const [stage, setStage] = useState<Stage>({ name: "sign in", signUp: false });
  const [error, setError] = useState(initialError ?? null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  async function google() {
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}${window.location.pathname}` },
    });
    // Else the browser's on its way to Google.
    if (error) {
      setError(said(error));
      setBusy(false);
    }
  }

  async function signIn(event: FormEvent, signUp: boolean) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (signUp) {
        const { data, error } = await supabase().auth.signUp({ email, password });
        if (error) throw error;
        // An email that has an account already gets one that isn't, with no identities, and no email.
        if (data.user && data.user.identities?.length === 0) throw { code: "user_already_exists" };
        if (data.session) return;
        setCode("");
        setStage({ name: "confirm", email });
        return;
      }
      const { error } = await supabase().auth.signInWithPassword({ email, password });
      if (error?.code === "email_not_confirmed") {
        const resent = await supabase().auth.resend({ type: "signup", email });
        if (resent.error) throw resent.error;
        setCode("");
        setStage({ name: "confirm", email });
        return;
      }
      if (error) throw error;
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent, address: string) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.verifyOtp({ email: address, token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(said(error));
  }

  async function resend(address: string) {
    setError(null);
    const { error } = await supabase().auth.resend({ type: "signup", email: address });
    setError(error ? said(error) : null);
  }

  const problem = error && <p role="alert" className={styles.error}>{error}</p>;
  switch (stage.name) {
    case "sign in":
      return (
        <>
          <h1 className={styles.title}>{title}</h1>
          {detail && <p className={styles.text}>{detail}</p>}
          {desktopHref && (
            <>
              <a className="button primary" href={desktopHref}>Open Void</a>
              <div className={styles.or}>or</div>
            </>
          )}
          <button className={`button primary ${styles.action}`} onClick={google} disabled={busy}>
            <FaGoogle aria-hidden="true" />
            Continue with Google
          </button>
          <p className={styles.text}>
            Void uses your Google email and profile for your account and team.{" "}
            <a className={styles.link} href="/privacy" target="_blank" rel="noreferrer">Privacy</a>
            {" · "}
            <a className={styles.link} href="/terms" target="_blank" rel="noreferrer">Terms</a>
          </p>
          <div className={styles.or}>{desktopHref ? "or email" : "or"}</div>
          <form className={styles.form} onSubmit={(event) => signIn(event, stage.signUp)}>
            <input className={styles.input} type="email" aria-label="Email" placeholder="Email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
            <input
              className={styles.input}
              type="password"
              aria-label="Password"
              placeholder="Password"
              autoComplete={stage.signUp ? "new-password" : "current-password"}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <button className={`button ${styles.action}`} disabled={busy}>
              {stage.signUp ? "Sign up" : "Log in"}
            </button>
          </form>
          {problem}
          <div className={styles.links}>
            <span>
              {stage.signUp ? "Have an account? " : "No account yet? "}
              <button className={styles.link} disabled={busy} onClick={() => (setError(null), setStage({ name: "sign in", signUp: !stage.signUp }))}>
                {stage.signUp ? "Log in" : "Sign up"}
              </button>
            </span>
          </div>
        </>
      );
    case "confirm":
      return (
        <>
          <h1 className={styles.title}>Check your email</h1>
          <p className={styles.text}>
            Enter the code sent to <strong>{stage.email}</strong>.
          </p>
          <form className={styles.form} onSubmit={(event) => confirm(event, stage.email)}>
            <input className={styles.input} inputMode="numeric" autoComplete="one-time-code" aria-label="Code" placeholder="Code" required value={code} onChange={(event) => setCode(event.target.value)} />
            <button className={`button primary ${styles.action}`} disabled={busy}>
              Confirm
            </button>
          </form>
          {problem}
          <div className={styles.links}>
            <button className={styles.link} disabled={busy} onClick={() => resend(stage.email)}>
              Send it again
            </button>
            <button className={styles.link} disabled={busy} onClick={() => (setError(null), setStage({ name: "sign in", signUp: true }))}>
              Use another email
            </button>
          </div>
        </>
      );
  }
}
