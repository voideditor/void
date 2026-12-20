import { execFile } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

/**
 * A part of the screen picked as the Mac's own screenshot picks it (a region dragged; Space, a window), as a PNG to attach to
 * a message: an input box's + › Take a screenshot (the user's call, Dec 20: "+ should open a menu with options"). None if
 * it's called off (Escape), or off a Mac.
 */
export async function takeScreenshot(): Promise<{ filename: string; mediaType: string; url: string } | null> {
  if (process.platform !== "darwin") return null;
  const file = path.join(tmpdir(), `void-screenshot-${process.pid}-${Date.now()}.png`);
  await promisify(execFile)("/usr/sbin/screencapture", ["-i", "-x", file]).catch(() => {});
  const bytes = await readFile(file).catch(() => null);
  await rm(file, { force: true }).catch(() => {});
  if (!bytes?.length) return null;
  return { filename: "Screenshot.png", mediaType: "image/png", url: `data:image/png;base64,${bytes.toString("base64")}` };
}
