import type { UIMessage } from "ai";
import { setTimeout as delay } from "node:timers/promises";
import { fieldsOf } from "../shared/messages";
import type { Thread } from "../shared/types";
import { arrivedAs } from "./chatInbox";
import { store } from "./data";
import { emit, type Handlers } from "./ipc";
import { replies } from "./replies";
import { notSent, SECOND, SURE, type SendEnd } from "./sendAnswer";

/**
 * What became of a message its chat has as unconfirmed (its answer lost, or its turn stopped as it was on its way), found out
 * and kept in its call's place: what its row says, and what its agent reads from then on.
 */

/** A call of a chat's that sent one. */
export type SentBy = { threadId: string; toolCallId: string };
/** What it turned out to be: there, by the ID the server gave it; or never sent. */
type Fate = { status: "requested" | "queued"; inboxId?: string | undefined } | { status: "not-sent"; note: string };
type Part = UIMessage["parts"][number];

/** When it's looked for, each so long after the one before: soon at first, then every 30 s, ten minutes in all. */
const LOOKS = [1, 2, 4, 8, 15, ...Array<number>(19).fill(30)];
/**
 * How long after it was sent one that isn't on the server never arrived. Later, it could have and be gone since: a session archived or
 * made private takes its messages with it, and has none of them as it's shared again.
 */
const TELLS_MS = 10 * 60_000;

const unconfirmed = (part: Part, toolCallId: string): part is Part & { output: unknown } =>
  "toolCallId" in part && part.toolCallId === toolCallId && part.state === "output-available" && fieldsOf(part.output).status === "unconfirmed";

/** Its call in the chat, while that's still in doubt. */
const inDoubt = (thread: Thread | null, toolCallId: string) => thread?.messages.flatMap((m) => m.parts ?? []).find((part) => unconfirmed(part, toolCallId));

/** Kept in the chat once no reply's going there: till then its message is the reply's to save. */
export async function settle({ threadId, toolCallId }: SentBy, fate: Fate): Promise<void> {
  while (replies.has(threadId)) await delay(SECOND / 4, undefined, { ref: false });
  const changed = await store.update(threadId, (thread) => {
    const part = inDoubt(thread, toolCallId);
    if (!part) return false;
    const { inboxId: _, note: __, replaces: ___, ...to } = fieldsOf(part.output);
    part.output = { ...to, ...fate };
    return true;
  }).catch(() => false); // Deleted meanwhile.
  if (changed) emit("chat:saved", threadId);
}

const following = new Set<string>();

/** Looks for the message of `request` (its own ID), sent `at`, till what became of it is known. */
export async function follow(by: SentBy, { id: chat, inboxId: request, replaces }: Pick<SendEnd, "id" | "inboxId" | "replaces">, at = Date.now()): Promise<void> {
  if (!request || following.has(request)) return;
  following.add(request);
  try {
    let waited = 0;
    for (const wait of LOOKS) {
      await delay(wait * SECOND, undefined, { ref: false });
      waited += wait;
      const found = await arrivedAs(request, chat);
      if (found) return await settle(by, found);
      if (found === null && waited >= SURE && Date.now() - at < TELLS_MS) return await settle(by, notSent("It never reached Void’s servers, so it’s safe to send again.", replaces));
    }
  } finally {
    following.delete(request);
  }
}

export const sentHandlers = {
  // One left in doubt as the app quit, its row shown again.
  followSent: async (threadId, toolCallId) => {
    const thread = await store.whole(threadId);
    const { id, inboxId, replaces } = fieldsOf(inDoubt(thread, toolCallId)?.output);
    const at = thread?.messages.find((m) => m.parts?.some((part) => unconfirmed(part, toolCallId)))?.createdAt;
    if (typeof id === "string" && typeof inboxId === "string") void follow({ threadId, toolCallId }, { id, inboxId, ...(typeof replaces === "string" && { replaces }) }, at).catch((err: unknown) => console.error("Couldn’t find out what became of a message:", err));
  },
} satisfies Partial<Handlers>;
