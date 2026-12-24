import type { FileUIPart } from "ai";
import { api } from "./api";
import type { MenuEntry } from "./RightClickMenu";
import { showError } from "./ui/ErrorPopups";

/** Clipboard images use PNG, including when the thumbnail is a cropped WebP or JPEG. */
async function asPng(url: string): Promise<Blob> {
  const image = new Image();
  // A saved chat's comes from an address of its own (main/chatImages.ts): asked for so, its pixels can be read.
  image.crossOrigin = "anonymous";
  image.src = url;
  await image.decode();
  const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Couldn’t read the image.");
  context.drawImage(image, 0, 0);
  return canvas.convertToBlob({ type: "image/png" });
}

export function imageMenu(file: FileUIPart): MenuEntry[] {
  const copy = () => navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(file.url) })]);
  const save = () => api.saveImage(file.filename ?? "Image", file.url);
  return [
    { label: "Copy image", run: () => void copy().catch((err: unknown) => showError("Couldn’t copy the image", err)) },
    { label: "Save image", run: () => void save().catch((err: unknown) => showError("Couldn’t save the image", err)) },
  ];
}
