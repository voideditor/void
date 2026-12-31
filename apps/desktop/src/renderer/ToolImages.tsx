import type { FileUIPart } from "ai";
import { Collapsible } from "radix-ui";
import { useRef, type ReactNode } from "react";
import { CHAT_IMAGE } from "../shared/chatImages";
import { viewFrom } from "./FileCards";
import { imageMenu } from "./imageMenu";
import { LineCounts } from "./LineCounts";
import type { Lines } from "./toolLines";
import { MenuOn } from "./RightClickMenu";

/** Only use bytes the tool returned (or where a saved chat's are: main/chatImages.ts). A path or web address alone may no longer show what the agent saw. */
function image(data: unknown, mediaType: unknown, filename: string): FileUIPart[] {
  if (typeof data !== "string" || !data || typeof mediaType !== "string" || !mediaType.startsWith("image/")) return [];
  return [{ type: "file", filename, mediaType, url: data.startsWith(`${CHAT_IMAGE}:`) ? data : `data:${mediaType};base64,${data}` }];
}

/** A plugin can return several images interleaved with text. */
function pluginImage(part: unknown): FileUIPart[] {
  if (!part || typeof part !== "object" || !("type" in part) || part.type !== "image" || !("data" in part) || !("mimeType" in part)) return [];
  return image(part.data, part.mimeType, "Image");
}

/** A file read from disk or the web, a browser screenshot, or an MCP result. */
function readImages(output: Record<string, unknown>): FileUIPart[] {
  if (Array.isArray(output.content)) return output.isError === true ? [] : output.content.flatMap(pluginImage);
  if (typeof output.image === "string") return image(output.image, output.mediaType || "image/png", "Screenshot");
  const name = output.path ?? output.url;
  return image(output.data, output.mediaType, typeof name === "string" ? name : "Image");
}

// The SDK keeps completed results while streaming the rest of a reply. Build their data URLs just once.
const byOutput = new WeakMap<object, FileUIPart[]>();
export function imagesOf(output: Record<string, unknown>): FileUIPart[] {
  const saved = byOutput.get(output);
  if (saved) return saved;
  const images = readImages(output);
  if (images.length) byOutput.set(output, images);
  return images;
}

/** Each call shows its own images but opens the whole run, in call order. */
export type Pictures = { gallery: FileUIPart[]; start: number; count: number };

/**
 * In a call's or run's line, after its words and before its caret: the lines it changed (toolLines.ts), in its fold button
 * (the user's call, Dec 22: "put after the ran tools thing instead of right aligning it", and in the line).
 */
export const ToolLines = ({ lines }: { lines: Lines | null }) => lines && <LineCounts className="tool-lines" lines={lines} />;

/** Under a call's or run's line, outside its fold button: its pictures, on a row of their own at the left. */
export function ToolImages(pictures: Pictures) {
  if (pictures.count === 0) return null;
  return (
    <div className="tool-aside">
      <Thumbnails {...pictures} />
    </div>
  );
}

/**
 * Under a run's line: folded, all its pictures; opened, its calls (`children`), each with its own under its line, never the run's there too
 * (Andrew's call, Dec 29: "when a tool group is expanded, its grouped images disappear"). Folded, no body, rather than Radix's hidden one,
 * nor its rows made: a long chat has hundreds of runs.
 */
export function RunBody({ open, gallery, children }: { open: boolean; gallery: FileUIPart[]; children: () => ReactNode }) {
  if (open) return <Collapsible.Content className="tool-group-body">{children()}</Collapsible.Content>;
  return <ToolImages gallery={gallery} start={0} count={gallery.length} />;
}

/** A call's pictures opened from its line (`line`), bigger over the window, at its first, as its thumbnail under it opens them. */
export function viewPictures(line: HTMLElement, { gallery, start }: Pictures) {
  const thumbnail = line.parentElement?.querySelector<HTMLElement>(".tool-thumbnail");
  if (thumbnail) viewFrom(gallery, thumbnail, start);
}

/** A run's class for the row its pictures take under its line, while they're there (RunBody). */
export const asideOf = (open: boolean, gallery: FileUIPart[]) => !open && gallery.length > 0 && "with-aside";

/** Each of them, never a +N in place of some: they've the row under the line to themselves (the user's call, Dec 23: "don't say +1 etc just show them all since we have the space"). */
function Thumbnails({ gallery, start, count }: Pictures) {
  if (!count) return null;
  return (
    <div className="tool-images">
      {gallery.slice(start, start + count).map((_, i) => <Thumbnail key={i} gallery={gallery} at={start + i} />)}
    </div>
  );
}

/** One, clicked or opened from its menu, bigger over the window, the run's others a key away (FileCards.tsx viewFrom). */
function Thumbnail({ gallery, at }: { gallery: FileUIPart[]; at: number }) {
  // The one its menu's for: right-clicked just before (its menu's MenuOn's, which keeps a ref of its own).
  const clicked = useRef<HTMLElement | null>(null);
  const file = gallery[at];
  if (!file) return null;
  const view = () => {
    if (clicked.current) viewFrom(gallery, clicked.current, at);
  };
  return (
    <MenuOn entries={() => imageMenu(file, view)}>
      <button
        type="button"
        className="tool-thumbnail"
        aria-haspopup="dialog"
        aria-label={`View ${file.filename ?? "image"} (${at + 1} of ${gallery.length})`}
        onContextMenu={(e) => (clicked.current = e.currentTarget)}
        onClick={(e) => viewFrom(gallery, e.currentTarget, at)}
      >
        <img src={file.url} alt="" loading="lazy" draggable={false} />
      </button>
    </MenuOn>
  );
}
