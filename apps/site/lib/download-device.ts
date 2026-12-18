import { UAParser } from "ua-parser-js";
import { REPO, type Files } from "./github";

export const LATEST = `${REPO}/releases/latest`;

type Chip = "arm64" | "x64";
type Platform = "mac" | "windows" | "linux";
type DeviceHints = { mobile?: boolean; platform?: string };

/** ARM runs on desktops too. Use the OS and device family to choose email, then the chip to choose an installer. */
export function isMobileDevice(userAgent: string, touch: boolean, hints?: DeviceHints): boolean {
  // Tablets may report mobile=false. Embedded browsers sometimes give only the name of their OS.
  if (hints?.mobile || /^(android|ios|ipados)$/i.test(hints?.platform ?? "")) return true;
  if (/\b(android|iphone|ipad|ipod|ios|ipados|harmonyos|kaios|windows phone)\b/i.test(userAgent)) return true;
  const parsed = new UAParser(userAgent);
  const { type } = parsed.getDevice();
  if (type === "mobile" || type === "tablet") return true;
  // Safari on iPadOS can report a Mac. Touch alone would also catch Windows and Linux laptops.
  return touch && parsed.getOS().name === "Mac OS";
}

/** Chromium browsers may report their chip even when their user agent says Intel. */
export async function hintedChip(): Promise<Chip | null> {
  const hints = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(keys: string[]): Promise<{ architecture?: string; bitness?: string }> } }).userAgentData;
  if (!hints?.getHighEntropyValues) return null;
  try {
    const { architecture, bitness } = await hints.getHighEntropyValues(["architecture", "bitness"]);
    if (architecture === "arm" && bitness !== "32") return "arm64";
    if (architecture === "x86" && bitness !== "32") return "x64";
  } catch {}
  return null;
}

function platformOf(os: string | undefined): Platform | null {
  if (!os) return null;
  if (/^Mac OS/i.test(os)) return "mac";
  if (os === "Windows") return "windows";
  if (/android|chrom|ios|harmony|tizen|kai/i.test(os)) return null;
  if (/linux|ubuntu|debian|fedora|mint|arch|centos|suse|gentoo|manjaro|elementary|pop|zorin|kali|red ?hat|mageia|deepin|slackware|nixos/i.test(os)) return "linux";
  return null;
}

/** Keep the releases page as a fallback when the browser reports no supported desktop platform. */
export function downloadFor(userAgent: string, hinted: Chip | null, touch: boolean, files: Files): string {
  const { os, cpu } = new UAParser(userAgent).getResult();
  const platform = platformOf(os.name);
  if (!platform || (platform === "mac" && touch)) return LATEST;
  const said = cpu.architecture === "arm64" ? "arm64" : cpu.architecture === "amd64" ? "x64" : null;
  const chip = hinted ?? (platform === "mac" ? null : said);
  const file =
    platform === "mac" ? (chip ? files[`mac-${chip}`] : files.mac) : platform === "linux" && chip === "arm64" ? files["linux-arm64"] : files[platform];
  return `${LATEST}/download/${file}`;
}
