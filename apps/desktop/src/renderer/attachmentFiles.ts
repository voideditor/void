import type { FileUIPart } from "ai";
import { createContext } from "react";

/** Attachments opened in the Files tab, by their key there; they're not the worktree's files, so they open read-only. */
const opened = new Map<string, FileUIPart>();
const keys = new WeakMap<FileUIPart, string>();

/** The same each time it's opened, so it opens in the same tab. */
export function attachmentKey(file: FileUIPart): string {
  const key = keys.get(file) ?? `attachment:${opened.size + 1}:${file.filename ?? "file"}`;
  keys.set(file, key);
  opened.set(key, file);
  return key;
}

export const isAttachment = (key: string) => key.startsWith("attachment:");
export const attachmentOf = (key: string): FileUIPart | null => opened.get(key) ?? null;

/** An attachment's text, or null for a binary one (a zero byte early on, as git tells). */
export function attachmentText(file: FileUIPart): string | null {
  const comma = file.url.indexOf(",");
  const data = file.url.slice(comma + 1);
  const bytes = file.url.slice(0, comma).endsWith(";base64") ? Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(data));
  return bytes.subarray(0, 8000).includes(0) ? null : new TextDecoder().decode(bytes);
}

/** What clicking an attachment does: opens it in the Files tab beside the chat. */
export const OpenAttachment = createContext<((file: FileUIPart) => void) | null>(null);
