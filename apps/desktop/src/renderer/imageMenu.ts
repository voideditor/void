import type { FileUIPart } from "ai";
import { api, platform } from "./api";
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

/** Where an image an agent read is on this computer, as its call named it (its name: ToolImages.tsx); none for a screenshot's or a plugin's. */
const onDisk = (file: FileUIPart): string | null => (file.filename && /^(?:\/|[A-Za-z]:[\\/])/.test(file.filename) ? file.filename : null);

/**
 * An image's right-click menu, its keys at its right: Open, where it shows small (`open`: bigger over the window, as its click does);
 * Show in Finder, one an agent read from a file (its own, never a saved chat's copy of it); then Copy image and Save image… (the
 * user's call, Dec 31: "with images you have to be able to ... click ... if there's something sensible you could do then fix it").
 */
export function imageMenu(file: FileUIPart, open?: () => void): MenuEntry[] {
  const copy = () => navigator.clipboard.write([new ClipboardItem({ "image/png": asPng(file.url) })]);
  const save = () => api.saveImage(file.filename ?? "Image", file.url);
  const path = onDisk(file);
  const [reveal, where] = platform === "darwin" ? ["Show in Finder", "in Finder"] : ["Show in folder", "in its folder"];
  const shows: MenuEntry[] = [
    ...(open ? [{ label: "Open", key: "o", run: open }] : []),
    ...(path ? [{ label: reveal, key: "f", run: () => void api.openInEditor("finder", path).catch((err: unknown) => showError(`Couldn’t show the image ${where}`, err)) }] : []),
  ];
  return [
    ...shows,
    ...(shows.length > 0 ? ["separator" as const] : []),
    { label: "Copy image", key: "c", run: () => void copy().catch((err: unknown) => showError("Couldn’t copy the image", err)) },
    { label: "Save image…", key: "s", run: () => void save().catch((err: unknown) => showError("Couldn’t save the image", err)) },
  ];
}
