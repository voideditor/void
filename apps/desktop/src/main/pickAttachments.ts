import { dialog, type OpenDialogOptions } from "electron";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { PickedAttachment } from "../shared/types";
import { modelFileType } from "./agent/files";
import { appWindow } from "./ipc";

/** Only paths returned by the native picker reach the filesystem. Never enumerate a selected folder. */
async function picked(files: string[]): Promise<PickedAttachment[]> {
  const result: PickedAttachment[] = [];
  for (const file of files) {
    const info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      result.push({ kind: "folder", path: file });
      continue;
    }
    const bytes = info?.isFile() ? await readFile(file).catch(() => null) : null;
    if (!bytes) throw new Error(`Couldn’t read ${path.basename(file)}.`);
    result.push({ kind: "file", path: file, bytes, mediaType: modelFileType(file)?.mediaType ?? "" });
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
