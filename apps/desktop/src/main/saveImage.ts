import { dialog } from "electron";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { CHAT_IMAGE } from "../shared/chatImages";
import { chatImage } from "./chatImages";
import { store } from "./data";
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

/** A data URL's bytes and type. */
function fromData(url: string): { bytes: Buffer; type: string } | null {
  const header = /^data:(image\/[^;,]+);base64,/i.exec(url);
  return header?.[1] ? { bytes: Buffer.from(url.slice(header[0].length), "base64"), type: header[1] } : null;
}

/** Save exactly what the chat kept. Only the native dialog supplies the destination. */
export async function saveImage(name: string, url: string): Promise<void> {
  const win = appWindow();
  if (!win) return;
  const image = url.startsWith(`${CHAT_IMAGE}:`) ? await chatImage(url, (id) => store.whole(id)) : fromData(url);
  const format = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i.exec(image?.type ?? "")?.[1]?.toLowerCase();
  if (!image || !format) throw new Error("Unsupported image format.");
  const { bytes } = image;
  if (!bytes.length) throw new Error("The image is empty.");
  const choice = await dialog.showSaveDialog(win, {
    title: "Save image",
    defaultPath: imageName(name, format),
    filters: [{ name: format.toUpperCase(), extensions: format === "jpeg" || format === "jpg" ? ["jpg", "jpeg"] : [format] }],
    properties: ["createDirectory", "showOverwriteConfirmation"],
  });
  if (!choice.canceled && choice.filePath) await writeFile(choice.filePath, bytes);
}
