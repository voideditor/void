import type { FileUIPart } from "ai";
import { CHAT_IMAGE } from "../shared/chatImages";
import { viewFrom } from "./FileCards";
import { imageMenu } from "./imageMenu";
import { LineCounts } from "./LineCounts";
import type { Lines } from "./toolLines";
import { MenuOn } from "./RightClickMenu";

const PREVIEWS = 3;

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

/** Beside a call's or run's line, outside its fold button: its pictures, at the right (Andrew's call, Dec 24: "its bad to show images on the next line"). */
export function ToolImages(pictures: Pictures) {
  if (pictures.count === 0) return null;
  return (
    <div className="tool-aside">
      <Thumbnails {...pictures} />
    </div>
  );
}

/** Its first three, then a +N that opens the first past them: beside the line there's room for so many. */
function Thumbnails({ gallery, start, count }: Pictures) {
  if (!count) return null;
  const more = count - PREVIEWS;
  return (
    <div className="tool-images">
      {gallery.slice(start, start + Math.min(count, PREVIEWS)).map((file, i) => (
        <MenuOn key={i} entries={() => imageMenu(file)}>
          <button
            type="button"
            className="tool-thumbnail"
            aria-haspopup="dialog"
            aria-label={`View ${file.filename ?? "image"} (${start + i + 1} of ${gallery.length})`}
            onClick={(e) => viewFrom(gallery, e.currentTarget, start + i)}
          >
            <img src={file.url} alt="" loading="lazy" draggable={false} />
          </button>
        </MenuOn>
      ))}
      {more > 0 && (
        <button
          type="button"
          className="tool-images-more"
          aria-haspopup="dialog"
          aria-label={`View ${more} more ${more === 1 ? "image" : "images"}`}
          onClick={(e) => viewFrom(gallery, e.currentTarget, start + PREVIEWS)}
        >
          +{more}
        </button>
      )}
    </div>
  );
}
