"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { FiCheck, FiCopy, FiMail, FiX } from "react-icons/fi";
import { siteUrl } from "../lib/site-url";
import { useAccount } from "./site-account";
import styles from "./download-email.module.css";

const link = `${siteUrl}/`;
const draft = `mailto:?subject=Download%20Void&body=${encodeURIComponent("Open this link on your computer and choose Download to install Void.\n\n" + link)}`;

export default function DownloadEmail({ enabled, onClose }: { enabled: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const account = useAccount();
  const [email, setEmail] = useState(account?.user?.email ?? "");
  const [status, setStatus] = useState<"ready" | "sending" | "sent" | "failed" | "limited" | "invalid">("ready");
  const [copy, setCopy] = useState<"ready" | "copied" | "manual">("ready");
  const busy = status === "sending";

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setStatus("sending");
    try {
      const response = await fetch("/api/download-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 429) setStatus("limited");
      else if (response.status === 400) setStatus("invalid");
      else if (response.ok && (await response.json()).ok) setStatus("sent");
      else setStatus("failed");
    } catch {
      setStatus("failed");
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopy("copied");
    } catch {
      setCopy("manual");
    }
  }

  return (
    <dialog ref={dialog} className={`${styles.dialog} ph-no-capture`} aria-labelledby="download-email-title"
      onClose={onClose} onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
      <div className={styles.content}>
        <button type="button" className={styles.close} aria-label="Close" onClick={() => dialog.current?.close()}>
          <FiX aria-hidden="true" />
        </button>
        {status === "sent" ? (
          <>
            <h2 id="download-email-title" role="status">Check your inbox</h2>
            <p>We sent a download link to <bdi>{email.trim()}</bdi>. Open it on your computer to install Void.</p>
            <button type="button" className="button primary" onClick={() => dialog.current?.close()}>Done</button>
          </>
        ) : (
          <>
            <h2 id="download-email-title">Get Void on desktop</h2>
            <p>{enabled ? "We’ll email you a link to download Void on your computer." : "Send yourself a download link to open on your computer."}</p>
            {enabled && (
              <form onSubmit={send}>
                <input aria-label="Email address" type="email" name="email" autoComplete="email" placeholder="you@example.com"
                  required maxLength={254} value={email} disabled={busy} onChange={event => { setEmail(event.target.value); setStatus("ready"); }} />
                {status === "invalid" && <p role="alert">Enter a valid email address.</p>}
                {status === "limited" && <p role="alert">Too many requests. Copy the link or try again later.</p>}
                {status === "failed" && <p role="alert">We couldn’t confirm the send. Check your inbox or use your email app.</p>}
                <button className="button primary" disabled={busy}>
                  <FiMail aria-hidden="true" />{busy ? "Sending…" : "Send email"}
                </button>
              </form>
            )}
            {(!enabled || status === "failed") && (
              <a className={enabled ? "button" : "button primary"} href={draft}><FiMail aria-hidden="true" />Open email app</a>
            )}
            {copy === "manual" ? <input readOnly aria-label="Download link" value={link} onFocus={event => event.target.select()} /> : (
              <button type="button" className={styles.copy} onClick={copyLink} aria-live="polite">
                {copy === "copied" ? <><FiCheck aria-hidden="true" />Link copied</> : <><FiCopy aria-hidden="true" />Copy link</>}
              </button>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
