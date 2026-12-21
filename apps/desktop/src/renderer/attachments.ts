import { inlineFile, LINKED_FILE, MAX_SNAPSHOT_BYTES } from "../shared/attachmentTypes";
import type { Attachment, PickedAttachment } from "../shared/types";
import { home, linkFile, pathOf, platform } from "./api";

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

/** A file's type is only a hint. Code often has none, or a wrong one (.ts is video). */
function mediaTypeOf(bytes: Uint8Array, type: string): string {
  if (inlineFile(type)) return type;
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(type) ? type : "";
  if (!bytes.includes(0)) {
    try {
      utf8.decode(bytes);
      return mime.startsWith("text/") && mime !== FOLDER_TYPE ? mime : "text/plain";
    } catch {
      // Non-UTF-8 files keep their bytes too.
    }
  }
  return mime && !mime.startsWith("text/") && mime !== LINKED_FILE ? mime : "application/octet-stream";
}

/** Files made by a page or the clipboard may have no path. Keep their bytes even when large. */
async function fromBrowser(file: File): Promise<PickedAttachment> {
  const path = pathOf(file);
  if (path && file.size > MAX_SNAPSHOT_BYTES) return { kind: "link", path, url: await linkFile(file) };
  return { kind: "file", path, bytes: new Uint8Array(await file.arrayBuffer()), mediaType: file.type };
}

async function attachment(file: File | PickedAttachment): Promise<Attachment | null> {
  try {
    const source = file instanceof File ? await fromBrowser(file) : file;
    if (source.kind === "unreadable") return null;
    const { path } = source;
    const filename = file instanceof File ? file.name : path.slice(path.lastIndexOf(sep) + 1) || path;
    const from = folderOf(path);
    const info = { filename, ...(from && { from }) };
    if (source.kind === "link") return { type: "file", mediaType: LINKED_FILE, url: source.url, ...info };
    if (source.kind === "folder") return { type: "file", mediaType: FOLDER_TYPE, url: textDataUrl(path, FOLDER_TYPE), ...info };
    const mediaType = mediaTypeOf(source.bytes, source.mediaType);
    return { type: "file", mediaType, url: dataUrl(source.bytes, mediaType), ...info };
  } catch {
    return null;
  }
}

/** Why some files dropped weren't taken. */
export const TURNED_AWAY = "Couldn’t read one or more files.";

/** Never traverse a dropped directory. */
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
