import type { Attachment, PickedAttachment } from "../shared/types";
import { home, pathOf, platform } from "./api";

/** Kinds of file both providers take as they are. Any other file is sent as text, if it is text. */
const SENT_AS_IS = new Set(["application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp"]);
const utf8 = new TextDecoder("utf-8", { fatal: true });
const sep = platform === "win32" ? "\\" : "/";
export const FOLDER_TYPE = "text/x-void-folder";

/** Bytes as a data URL, in base64: a chunk at a time, as String.fromCharCode takes only so many arguments. */
function dataUrl(bytes: Uint8Array, mediaType: string): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mediaType};base64,${btoa(binary)}`;
}

export const textDataUrl = (text: string, mediaType: string) => dataUrl(new TextEncoder().encode(text), mediaType);

/** Where a file dropped came from, as its card says it: the folder it's in, the home folder as ~; null for one not on disk. */
function folderOf(full: string): string | null {
  const cut = full.lastIndexOf(sep);
  if (cut < 0) return null;
  const folder = full.slice(0, cut === 2 && full[1] === ":" ? 3 : cut) || sep;
  return home && (folder === home || folder.startsWith(home + sep)) ? `~${folder.slice(home.length)}` : folder;
}

/**
 * A file as it's sent: a PDF or an image as it is, anything else as text, whatever its type says (code often has none, or a
 * wrong one: .ts is video). A folder carries just its location as text, never the files inside it.
 */
async function attachment(file: File | PickedAttachment): Promise<Attachment | null> {
  try {
    const path = file instanceof File ? pathOf(file) : file.path;
    const filename = file instanceof File ? file.name : path.slice(path.lastIndexOf(sep) + 1) || path;
    const from = folderOf(path);
    const info = { filename, ...(from && { from }) };
    if ("kind" in file && file.kind === "folder") {
      return { type: "file", mediaType: FOLDER_TYPE, url: textDataUrl(path, FOLDER_TYPE), ...info };
    }
    const bytes = file instanceof File ? new Uint8Array(await file.arrayBuffer()) : file.bytes;
    const type = file instanceof File ? file.type : file.mediaType;
    const asIs = SENT_AS_IS.has(type);
    if (!asIs && bytes.includes(0)) return null;
    if (!asIs) utf8.decode(bytes); // throws if it isn't text
    const mediaType = asIs || type.startsWith("text/") ? type : "text/plain";
    return { type: "file", mediaType, url: dataUrl(bytes, mediaType), ...info };
  } catch {
    return null;
  }
}

/** Why some files dropped weren't taken. */
export const TURNED_AWAY = "Only text files, images and PDFs can be attached.";

/** Take a snapshot of each file at attachment time. Never traverse a dropped directory. */
export function droppedFiles(data: DataTransfer): (File | PickedAttachment)[] {
  const items = Array.from(data.items).filter((item) => item.kind === "file");
  return Array.from(data.files, (file, i) => {
    const path = items[i]?.webkitGetAsEntry()?.isDirectory && pathOf(file);
    return path ? { kind: "folder", path } : file;
  });
}

export async function attachmentsOf(files: (File | PickedAttachment)[]): Promise<{ attached: Attachment[]; turnedAway: boolean }> {
  const read = await Promise.all(files.map(attachment));
  const attached = read.filter((file) => file !== null);
  return { attached, turnedAway: attached.length < read.length };
}
