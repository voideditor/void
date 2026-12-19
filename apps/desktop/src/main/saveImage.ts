import { dialog } from "electron";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { appWindow } from "./ipc";

// The name can be a path, a web address or a plugin's label. Only use its last part and supply the extension ourselves.
function imageName(name: string, format: string): string {
  const source = /^https?:\/\//i.test(name) ? URL.parse(name)?.pathname : name;
  const leaf = path.win32.basename(source ?? "");
  const stem = path.parse(leaf).name.replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, "_").replace(/^[. ]+/, "").slice(0, 80).trim();
  const base = !stem || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(stem) ? "Image" : stem;
  const extension = format === "jpeg" && !/\.jpeg$/i.test(leaf) ? "jpg" : format;
  return base + "." + extension;
}

/** Save exactly what the chat kept. Only the native dialog supplies the destination. */
export async function saveImage(name: string, url: string): Promise<void> {
  const win = appWindow();
  if (!win) return;
  const header = /^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i.exec(url);
  if (!header?.[1]) throw new Error("Unsupported image format.");
  const format = header[1].toLowerCase();
  const bytes = Buffer.from(url.slice(header[0].length), "base64");
  if (!bytes.length) throw new Error("The image is empty.");
  const choice = await dialog.showSaveDialog(win, {
    title: "Save image",
    defaultPath: imageName(name, format),
    filters: [{ name: format.toUpperCase(), extensions: format === "jpeg" || format === "jpg" ? ["jpg", "jpeg"] : [format] }],
    properties: ["createDirectory", "showOverwriteConfirmation"],
  });
  if (!choice.canceled && choice.filePath) await writeFile(choice.filePath, bytes);
}
