import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { LINKED_FILE, MAX_SNAPSHOT_BYTES } from "../shared/attachmentTypes";
import { fakeEncryptor, safeStorageEncryptor, Secrets } from "./secrets";
import type { Store } from "./store";

// A chat can contain imported or edited data. A path in a message alone must never authorize a read.
const prefix = `data:${LINKED_FILE};v=1;file=`;
const unavailable = "This link is no longer valid. Ask the user to attach the file again.";
const keys = new WeakMap<Store, Promise<string>>();

async function loadKey(dir: string) {
  const encryptor = process.argv.includes("--mock-ai") ? fakeEncryptor : safeStorageEncryptor;
  const secrets = new Secrets(path.join(dir, "attachment-key.json"), encryptor);
  const saved = await secrets.get("key");
  if (saved) return saved;
  const key = randomBytes(32).toString("base64url");
  await secrets.save("key", key);
  return key;
}

async function signature(store: Store, identity: string, encoded: string) {
  let key = keys.get(store);
  if (!key) {
    key = loadKey(store.dir).catch((error: unknown) => {
      keys.delete(store);
      throw error;
    });
    keys.set(store, key);
  }
  return createHmac("sha256", await key).update(`${identity}:${encoded}`).digest();
}

const fileId = (info: BigIntStats) => `${info.dev}.${info.ino}.${info.birthtimeNs}`;

/** Only called for files the user selected in the native dialog or gave to the preload as native Files. */
export async function linkFile(store: Store, file: string) {
  if (!path.isAbsolute(file)) throw new Error("Expected a local file.");
  const info = await stat(file, { bigint: true });
  if (!info.isFile() || info.size <= MAX_SNAPSHOT_BYTES) throw new Error("Expected a large, regular file.");
  const identity = fileId(info);
  const encoded = Buffer.from(file).toString("base64");
  const proof = await signature(store, identity, encoded);
  return `${prefix}${identity};sig=${proof.toString("base64url")};base64,${encoded}`;
}

/** Verify the link before touching the path, then check the open handle before reading even one byte. */
export async function readLink(store: Store, url: string, offset: number, length: number) {
  const match = url.startsWith(prefix) && /^([\d.-]+);sig=([\w-]{43});base64,([a-zA-Z0-9+/=]+)$/.exec(url.slice(prefix.length));
  if (!match || !match[1] || !match[2] || !match[3]) throw new Error(unavailable);
  const [, identity, proof, encoded] = match;
  const expected = await signature(store, identity, encoded);
  if (!timingSafeEqual(expected, Buffer.from(proof, "base64url"))) throw new Error(unavailable);
  const file = Buffer.from(encoded, "base64").toString();
  try {
    // Avoid opening a replacement (including a device or pipe). Recheck on the handle in case it changed during open.
    const target = await realpath(file);
    if (fileId(await stat(target, { bigint: true })) !== identity) throw new Error(unavailable);
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat({ bigint: true });
      if (!info.isFile() || fileId(info) !== identity) throw new Error(unavailable);
      const size = Number(info.size);
      const buffer = Buffer.alloc(Math.min(length, Math.max(0, size - offset)));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset);
      return { size, chunk: buffer.subarray(0, bytesRead), path: file };
    } finally {
      await handle.close();
    }
  } catch {
    throw new Error(unavailable);
  }
}
