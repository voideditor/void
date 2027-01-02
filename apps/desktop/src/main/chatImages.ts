import { protocol, type CustomScheme } from "electron";
import { CHAT_IMAGE } from "../shared/chatImages";
import type { Message, Thread } from "../shared/types";

// The pictures an agent looked at (screenshots, images it read) are kept in its chat as they came, in base64: about four fifths
// of a long one. The page isn't handed them with its messages (docs/design.md, Nothing freezes) but where each is (`light`), and
// asks for those it draws, as it draws them (`serveChatImages`). Chats are saved as ever, bytes and all.

/** Shorter than this, in characters, a picture's sent as it is. */
const SMALL = 4000;

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === "object" && value !== null;

/**
 * A call's output with each file's bytes in it (a plugin's pictures, a screenshot, a file read) put through `change`: given
 * them, their type and which of the output's they are. The output itself, with none long enough to matter.
 */
function withBytes(output: Fields, change: (data: string, type: string, n: number) => string): Fields {
  let n = 0;
  const one = (holder: Fields, name: "data" | "image", type: unknown): Fields => {
    const data = holder[name];
    return typeof data === "string" && data.length > SMALL && typeof type === "string" ? { ...holder, [name]: change(data, type, n++) } : holder;
  };
  if (Array.isArray(output.content)) {
    const content = output.content.map((part: unknown) => (isFields(part) && part.type === "image" ? one(part, "data", part.mimeType) : part));
    return n > 0 ? { ...output, content } : output;
  }
  return typeof output.image === "string" ? one(output, "image", output.mediaType ?? "image/png") : one(output, "data", output.mediaType);
}

type Part = NonNullable<Message["parts"]>[number];
/** The call a part is, if it's one that gave something back: its ID, and that. */
const callOf = (part: Part): { id: string; output: Fields } | null => ("toolCallId" in part && "output" in part && isFields(part.output) ? { id: part.toolCallId, output: part.output } : null);

const lights = new WeakMap<Message, Message>();
function lighter(chat: string, message: Message): Message {
  const known = lights.get(message);
  if (known) return known;
  const parts = message.parts?.map((part) => {
    const call = callOf(part);
    if (!call) return part;
    const output = withBytes(call.output, (_data, _type, n) => `${CHAT_IMAGE}://${chat}/${[message.id, call.id, String(n)].map(encodeURIComponent).join("/")}`);
    return output === call.output ? part : { ...part, output };
  });
  const changed = parts?.some((part, i) => part !== message.parts?.[i]);
  const previous = message.edit && light(chat, message.edit.previous);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its parts as they were, but for the bytes in their outputs
  const made = (changed || previous ? { ...message, ...(changed && { parts }), ...(previous && { edit: { ...message.edit, previous } }) } : message) as Message;
  lights.set(message, made);
  return made;
}

/** A chat's messages as the page is sent them: where each of their pictures is, not its bytes. */
export const light = (chat: string, messages: Message[]): Message[] => messages.map((message) => lighter(chat, message));

/** A chat's message by its ID, or one a message edited since took the place of. */
function messageIn(messages: Message[], id: string): Message | undefined {
  return messages.find((m) => m.id === id) ?? messages.map((m) => m.edit && messageIn(m.edit.previous, id)).find(Boolean);
}

/** The picture at one of `light`'s addresses, in the chats `whole` reads: its bytes and type; null for none, or a file that isn't one. */
export async function chatImage(url: string, whole: (id: string) => Promise<Thread | null>): Promise<{ bytes: Buffer; type: string } | null> {
  const { protocol: scheme, host, pathname } = new URL(url);
  const [message = "", id = "", n = ""] = pathname.slice(1).split("/").map(decodeURIComponent);
  const thread = scheme === `${CHAT_IMAGE}:` ? await whole(host) : null;
  const call = thread && messageIn(thread.messages, message)?.parts?.map(callOf).find((c) => c?.id === id);
  const found: { bytes: Buffer; type: string }[] = [];
  if (call) {
    withBytes(call.output, (data, type, i) => {
      if (i === Number(n) && type.startsWith("image/")) found.push({ bytes: Buffer.from(data, "base64"), type });
      return data;
    });
  }
  return found[0] ?? null;
}

/** The scheme: registered before the app's ready (main.ts). Read by the page too, to copy one as a PNG. */
export const chatImageScheme: CustomScheme = { scheme: CHAT_IMAGE, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } };

/** Serves the app's page its chats' pictures. Not a browser tab's: those have a session of their own. */
export function serveChatImages(whole: (id: string) => Promise<Thread | null>): void {
  protocol.handle(CHAT_IMAGE, async ({ url }) => {
    const image = await chatImage(url, whole).catch(() => null);
    if (!image) return new Response(null, { status: 404 });
    // What a call gave back never changes.
    return new Response(new Uint8Array(image.bytes), { headers: { "content-type": image.type, "access-control-allow-origin": "*", "cache-control": "max-age=31536000, immutable" } });
  });
}
