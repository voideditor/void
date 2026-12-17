"use client";

import posthog from "posthog-js";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { FaGithub, FaStar } from "react-icons/fa";
import { FiDownload } from "react-icons/fi";
import { UAParser } from "ua-parser-js";
import { NAMED, REPO, formatStars, type Files } from "../lib/github";

/** The latest release: where Download goes until the visitor's platform is known, and for one with no app (a phone). */
const LATEST = `${REPO}/releases/latest`;

/** The latest release's files (lib/github.ts's latestFiles), given every page by the layout. */
const LatestFiles = createContext<Files>(NAMED);

/** Gives what's in it the latest release's files, for its Download buttons. */
export function DownloadFiles({ files, children }: { files: Files; children: ReactNode }) {
  return <LatestFiles.Provider value={files}>{children}</LatestFiles.Provider>;
}

type Platform = "mac" | "windows" | "linux";

/** The browser's own word on its chip (Chrome, Edge and their kin), if it gives one: "arm64" or "x64". */
async function hintedChip(): Promise<"arm64" | "x64" | null> {
  const hints = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(keys: string[]): Promise<{ architecture?: string; bitness?: string }> } }).userAgentData;
  if (!hints?.getHighEntropyValues) return null;
  try {
    const { architecture, bitness } = await hints.getHighEntropyValues(["architecture", "bitness"]);
    if (architecture === "arm" && bitness !== "32") return "arm64";
    if (architecture === "x86" && bitness !== "32") return "x64";
  } catch {}
  return null;
}

/** The visitor's platform, from the user agent (ua-parser-js): null for one Void doesn't run on. */
function platformOf(os: string | undefined): Platform | null {
  if (!os) return null;
  if (/^Mac OS/i.test(os)) return "mac";
  if (/^Windows/i.test(os)) return "windows";
  if (/android|chrom|ios|harmony|tizen|kai/i.test(os)) return null;
  if (/linux|ubuntu|debian|fedora|mint|arch|centos|suse|gentoo|manjaro|elementary|pop|zorin|kali|red ?hat|mageia|deepin|slackware|nixos/i.test(os)) return "linux";
  return null;
}

/**
 * The download for a browser with this user agent, and the chip it hints at, if it does: the app for its platform and chip,
 * or the latest release's page. touch: whether its screen takes touches, as an iPad's does (it says it's a Mac).
 */
export function downloadFor(userAgent: string, hinted: "arm64" | "x64" | null, touch: boolean, files: Files): string {
  const { os, cpu } = new UAParser(userAgent).getResult();
  const platform = platformOf(os.name);
  if (!platform || (platform === "mac" && touch)) return LATEST;
  const said = cpu.architecture === "arm64" ? "arm64" : cpu.architecture === "amd64" ? "x64" : null;
  const chip = hinted ?? (platform === "mac" ? null : said); // a Mac's user agent always says Intel, so only a hint counts there
  const file =
    platform === "mac" ? (chip ? files[`mac-${chip}`] : files.mac) : platform === "linux" && chip === "arm64" ? files["linux-arm64"] : files[platform];
  return `${LATEST}/download/${file}`;
}

/** Tells PostHog (instrumentation-client.ts) of a click on a link that's leaving the page, sent as it goes. */
export const clicked = (event: string, properties?: Record<string, string>) => posthog.capture(event, properties, { transport: "sendBeacon", send_instantly: true });

/** The download for the visitor's platform and chip, once they're known (the latest release's page till then), and its click for PostHog. */
export function useDownload(): { href: string; onClick: () => void } {
  const files = useContext(LatestFiles);
  const [href, setHref] = useState(LATEST);
  useEffect(() => {
    void hintedChip().then((hinted) => setHref(downloadFor(navigator.userAgent, hinted, navigator.maxTouchPoints > 1, files)), () => {});
  }, [files]);
  // The app's file it downloads (Void-arm64.dmg, say); none for the latest release's page.
  const file = href.split("/download/")[1];
  return { href, onClick: () => clicked("download_clicked", file ? { file } : undefined) };
}

/** Download, for the visitor's platform and chip once they're known, its icon first, as a link styled by `className`. */
export function DownloadButton({ className }: { className: string }) {
  const download = useDownload();
  return (
    <a className={className} href={download.href} onClick={download.onClick}>
      <FiDownload aria-hidden="true" />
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
