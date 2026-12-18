import type { Attachment } from "../shared/types";
import { home, pathOf, platform } from "./api";

/** Kinds of file both providers take as they are. Any other file is sent as text, if it is text. */
const SENT_AS_IS = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Bytes as a data URL, in base64: a chunk at a time, as String.fromCharCode takes only so many arguments. */
function dataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mediaType};base64,${btoa(binary)}`;
}

export const textDataUrl = (text: string, mediaType: string) => dataUrl(new TextEncoder().encode(text), mediaType);

/** Where a file dropped came from, as its card says it: the folder it's in, the home folder as ~; null for one not on disk. */
function folderOf(file: File): string | null {
  const full = pathOf(file);
  const sep = platform === "win32" ? "\\" : "/";
  const cut = full.lastIndexOf(sep);
  if (cut < 0) return null;
  const folder = full.slice(0, cut) || sep;
  return home && (folder === home || folder.startsWith(home + sep)) ? `~${folder.slice(home.length)}` : folder;
}

/**
 * A file as it's sent: a PDF or an image as it is, anything else as text, whatever its type says (code often has none, or a
 * wrong one: .ts is video); with where it came from. Null if it's none of these, or can't be read, as a folder can't.
 */
async function attachment(file: File): Promise<Attachment | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const asIs = SENT_AS_IS.has(file.type);
    if (!asIs && bytes.includes(0)) return null;
    if (!asIs) utf8.decode(bytes); // throws if it isn't text
    const mediaType = asIs || file.type.startsWith("text/") ? file.type : "text/plain";
    const from = folderOf(file);
    return { type: "file", mediaType, filename: file.name, url: dataUrl(bytes, mediaType), ...(from && { from }) };
  } catch {
    return null;
  }
}

/** Why some files dropped weren't taken. */
export const TURNED_AWAY = "Only text files, images and PDFs can be attached.";

/**
 * Files dropped, as they're sent (attachment), read at once: the message keeps its own copy of each, whatever becomes of the file
 * after. A folder stays one file, which can't be read, so its files aren't all read. Whether any couldn't be sent.
 */
export async function attachmentsOf(dropped: File[]): Promise<{ attached: Attachment[]; turnedAway: boolean }> {
  const read = await Promise.all(dropped.map(attachment));
  const attached = read.filter((file) => file !== null);
  return { attached, turnedAway: attached.length < read.length };
}
