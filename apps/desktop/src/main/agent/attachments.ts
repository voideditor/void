import type { FileUIPart } from "ai";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import { LINKED_FILE } from "../../shared/attachmentTypes";
import { readLink } from "../attachmentLinks";
import type { Store } from "../store";
import { tool, type ToolContext } from "./context";

/** Part positions distinguish files even when they have the same name in the same message. */
export function attachmentInfo(message: string, index: number, file: FileUIPart) {
  const info = { id: `${message}/${index}`, filename: file.filename ?? "file" };
  return file.mediaType === LINKED_FILE ? { ...info, linked: true } : { ...info, mediaType: file.mediaType };
}

/** Only the saved snapshot. Never read a path or fetch a URL supplied by a message. */
export function attachmentBytes(file: FileUIPart) {
  const comma = file.url.indexOf(",");
  if (!file.url.startsWith("data:") || comma < 0) throw new Error("Missing attachment data.");
  const data = file.url.slice(comma + 1);
  return file.url.slice(0, comma).endsWith(";base64") ? Buffer.from(data, "base64") : Buffer.from(decodeURIComponent(data));
}

/** A command can process a large file without passing its bytes through the model or writing into the project. */
async function copyForCommand(ctx: ToolContext, name: string, bytes: Buffer) {
  ctx.signal.throwIfAborted();
  ctx.attachmentDir ??= mkdtemp(path.join(tmpdir(), "void-attachments-"));
  const ext = /\.[a-z0-9]{1,16}$/i.exec(name)?.[0] ?? "";
  const full = path.join(await ctx.attachmentDir, randomUUID() + ext);
  await writeFile(full, bytes, { flag: "wx", mode: 0o600, signal: ctx.signal });
  return full;
}

export async function releaseAttachments(ctx: ToolContext) {
  if (ctx.attachmentDir) await rm(await ctx.attachmentDir, { recursive: true, force: true });
}

const pageSize = 3072;

/** Base64 encodes three bytes per quartet. Decode only the quartets covering the requested page. */
function snapshotPage(file: FileUIPart, offset: number) {
  const comma = file.url.indexOf(",");
  if (!file.url.startsWith("data:") || comma < 0 || !file.url.slice(0, comma).endsWith(";base64")) {
    const bytes = attachmentBytes(file);
    return { size: bytes.length, chunk: bytes.subarray(offset, offset + pageSize) };
  }
  const encoded = file.url.slice(comma + 1);
  const size = Buffer.byteLength(encoded, "base64");
  const from = Math.floor(offset / 3) * 4;
  const to = Math.ceil((offset + pageSize) / 3) * 4;
  const bytes = Buffer.from(encoded.slice(from, to), "base64");
  return { size, chunk: bytes.subarray(offset % 3, offset % 3 + pageSize) };
}

/** When a page splits a UTF-8 character, start the next page at the beginning of that character. */
function page(chunk: Buffer, size: number, offset: number, text: boolean) {
  const end = offset + chunk.length;
  const more = chunk.length > 0 && end < size;
  if (!text) return { size, offset, base64: chunk.toString("base64"), next: more ? end : null };
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const value = decoder.decode(chunk, { stream: more });
    return { size, offset, text: value, next: more ? offset + Buffer.byteLength(value) : null };
  } catch {
    throw new Error("Invalid UTF-8 at this offset. Use base64 for binary data.");
  }
}

export function attachmentTools(ctx: ToolContext, store: Store) {
  const commands = ctx.cwd !== null && !ctx.background?.readOnly;
  return {
    read_attachment: tool({
      description: `Read a file the user attached to this chat, wherever it is on their computer. Call it without an id to list the attachments. You get up to ${pageSize.toLocaleString("en-US")} bytes at a time, so if next isn't null, call it again with that as offset.` +
        (commands ? " To use the file in a command, set format to path. You get the path of the original, which you shouldn't change, or of a copy that lasts until your reply ends." : ""),
      inputSchema: z.object({
        id: z.string().optional().describe("The attachment's id. Leave it out to list them."),
        offset: z.number().int().nonnegative().optional().describe("Which byte to start from (0 by default)."),
        format: z.enum(commands ? ["base64", "text", "path"] : ["base64", "text"]).optional().describe(`How you want it: "text"${commands ? ', "base64" (the default) or "path"' : ' or "base64" (the default)'}.`),
      }),
      execute: async ({ id, offset = 0, format }) => {
        // Include attachments delivered while this turn was running, but never drafts or other chats.
        const { messages } = await store.need(ctx.threadId);
        const files = messages.flatMap((m) => m.role !== "user" || m.inboxId !== undefined || m.viaChat || m.app ? [] :
          (m.parts ?? []).flatMap((part, i) => part.type === "file" ? [{ info: attachmentInfo(m.id, i, part), part }] : []));
        if (id === undefined) return files.map(({ info }) => info);
        const entry = files.find(({ info }) => info.id === id);
        if (!entry) throw new Error("No such attachment in this chat.");
        const { info, part } = entry;
        const forCommand = commands && format === "path";
        if (part.mediaType === LINKED_FILE) {
          const link = await readLink(store, part.url, offset, forCommand ? 0 : pageSize);
          if (forCommand) return { ...info, size: link.size, path: link.path };
          return { ...info, ...page(link.chunk, link.size, offset, format === "text") };
        }
        if (forCommand) {
          const bytes = attachmentBytes(part);
          return { ...info, size: bytes.length, path: await copyForCommand(ctx, info.filename, bytes) };
        }
        const { chunk, size } = snapshotPage(part, offset);
        return { ...info, ...page(chunk, size, offset, format === "text") };
      },
    }),
  };
}
