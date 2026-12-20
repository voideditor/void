import { dialog, type BrowserWindow, type OpenDialogOptions } from "electron";
import { readFile, stat } from "node:fs/promises";
import { MAX_SNAPSHOT_BYTES } from "../shared/attachmentTypes";
import type { PickedAttachment } from "../shared/types";
import { modelFileType } from "./agent/files";
import { linkFile } from "./attachmentLinks";
import { store } from "./data";
import { appWindow } from "./ipc";

/** Private to the app preload, which derives the path from a disk-backed File. */
export function registerAttachmentLinks(win: BrowserWindow) {
  win.webContents.ipc.handle("attachment:link", (event, file: unknown) => {
    if (event.senderFrame !== win.webContents.mainFrame || typeof file !== "string") throw new Error("Invalid file.");
    return linkFile(store, file);
  });
}

/** Only paths returned by the native picker reach the filesystem. Never enumerate a selected folder. */
async function picked(files: string[]): Promise<PickedAttachment[]> {
  const result: PickedAttachment[] = [];
  for (const file of files) {
    try {
      const info = await stat(file);
      if (info.isDirectory()) result.push({ kind: "folder", path: file });
      else if (!info.isFile()) result.push({ kind: "unreadable" });
      else if (info.size > MAX_SNAPSHOT_BYTES) result.push({ kind: "link", path: file, url: await linkFile(store, file) });
      else result.push({ kind: "file", path: file, bytes: await readFile(file), mediaType: modelFileType(file)?.mediaType ?? "" });
    } catch {
      // Keep the other selections. The composer reports unreadable files the same way as for a drop.
      result.push({ kind: "unreadable" });
    }
  }
  return result;
}

/** Only macOS supports a single dialog for both files and folders. */
export async function pickAttachments(kind?: "file" | "folder"): Promise<PickedAttachment[]> {
  const win = appWindow();
  if (!win) return [];
  const properties: NonNullable<OpenDialogOptions["properties"]> = ["multiSelections"];
  if (kind !== "folder") properties.push("openFile");
  if (kind === "folder" || (!kind && process.platform === "darwin")) properties.push("openDirectory");
  const choice = await dialog.showOpenDialog(win, { buttonLabel: "Add", properties });
  return choice.canceled ? [] : picked(choice.filePaths);
}
