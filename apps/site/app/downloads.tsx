"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { FaGithub, FaStar } from "react-icons/fa";
import { FiDownload, FiMail } from "react-icons/fi";
import { analytics } from "../lib/analytics";
import { downloadFor, hintedChip, isMobileDevice, LATEST } from "../lib/download-device";
import { REPO, formatStars, type Files } from "../lib/github";
import { googleClick } from "../lib/google-analytics";
import DownloadEmail from "./download-email";

type DownloadTarget = { href: string } | { email: () => void };
const Download = createContext<DownloadTarget>({ href: LATEST });

/** All download actions share one platform check and one email dialog. */
export function DownloadFiles({ files, children }: { files: Files; children: ReactNode }) {
  const [target, setTarget] = useState<DownloadTarget>({ href: LATEST });
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const { userAgent, maxTouchPoints } = navigator;
    const touch = maxTouchPoints > 1;
    const hints = (navigator as Navigator & { userAgentData?: { mobile?: boolean; platform?: string } }).userAgentData;
    if (isMobileDevice(userAgent, touch, hints)) {
      setTarget({ email: () => setOpen(true) });
      return;
    }
    let active = true;
    void hintedChip().then(chip => {
      if (active) setTarget({ href: downloadFor(userAgent, chip, touch, files) });
    });
    return () => { active = false; };
  }, [files]);

  return (
    <Download.Provider value={target}>
      {children}
      {open && <DownloadEmail onClose={() => setOpen(false)} />}
    </Download.Provider>
  );
}

/** Only the action name goes to Google. PostHog also records which installer was offered. */
export function clicked(event: "download_clicked" | "github_clicked", properties?: Record<string, string>) {
  void analytics()?.then(client => client?.capture(event, properties, { transport: "sendBeacon", send_instantly: true }));
  googleClick(event);
}

export function DownloadButton({ className, placement }: { className: string; placement?: "header" }) {
  const target = useContext(Download);
  if ("email" in target) {
    return (
      <button type="button" className={className} onClick={target.email} aria-haspopup="dialog">
        <FiMail aria-hidden="true" />
        Send email
      </button>
    );
  }
  const file = target.href.split("/download/")[1];
  return (
    <a className={className} href={target.href} onClick={() => clicked("download_clicked", file ? { file } : undefined)}>
      {!placement && <FiDownload aria-hidden="true" />}
      Download
    </a>
  );
}

/** The code on GitHub, its circled mark first, then its stars once GitHub's said how many (lib/github.ts). */
export function GitHubButton({ label, stars, className = "button" }: { label: string; stars: number | null; className?: string }) {
  return (
    <a className={className} href={REPO} target="_blank" rel="noopener noreferrer" aria-label={stars === null ? undefined : `${label}, ${stars.toLocaleString("en")} stars`} onClick={() => clicked("github_clicked")}>
      <FaGithub aria-hidden="true" />
      {label}
      {stars !== null && (
        <span className="gh-stars" aria-hidden="true">
          <FaStar />
          {formatStars(stars)}
        </span>
      )}
    </a>
  );
}

/** Download, for the visitor's platform and chip once they're known; and the code on GitHub with its stars. Icons first. */
export default function Downloads({ stars }: { stars: number | null }) {
  return (
    <div className="downloads">
      <DownloadButton className="button primary" />
      <GitHubButton label="GitHub" stars={stars} />
    </div>
  );
}
