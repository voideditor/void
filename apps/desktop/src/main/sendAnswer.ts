import type { PostgrestSingleResponse } from "@supabase/supabase-js";
import { setTimeout as delay } from "node:timers/promises";

/** What's heard of a message sent to a chat on another computer (chatInbox.ts), its answer lost or its turn stopped too. */

/** No answer came from the server: what it was asked may be done. */
export class Unanswered extends Error {}
/** It never reached the server. */
export class NeverLeft extends Error {}

const FIND_OUT = "Before you send it again, find out with check_message and this inboxId, as it could arrive twice.";
export const UNCONFIRMED = `Void’s servers didn’t answer, so this may or may not have gone. ${FIND_OUT}`;

/** How a call to send a message ends: what its chat keeps, and its agent reads. In doubt, `replaces` is the message it was to take the place of. */
export type SendEnd = { id: string; title: string; by?: string; status: string; inboxId?: string; replaces?: string; note?: string };
type To = Pick<SendEnd, "id" | "title" | "by">;
/** It wasn't sent, and why; nor then was the one it was to replace (`replaces`) touched. */
export const notSent = (why: string, replaces?: string) => ({ status: "not-sent" as const, note: `${why}${replaces ? " The message it was to replace hasn’t been changed, so that one still stands." : ""}` });
/** As its turn's stopped (`stopped`, by whom, in words): one that hadn't left isn't sent; one that had can have gone, whatever's stopped. */
export const stoppedBefore = (to: To, replaces?: string) => (stopped: string): SendEnd => ({ ...to, ...notSent(`${stopped} It wasn’t sent.`, replaces) });
export const stoppedAfter = (to: To, request: string, replaces?: string) => (stopped: string): SendEnd =>
  ({ ...to, status: "unconfirmed", inboxId: request, ...(replaces && { replaces }), note: `${stopped} It had already left, so it may have gone. ${FIND_OUT}` });

/** The checks' (--mock-ai): a tenth as long. */
export const SECOND = process.argv.includes("--mock-ai") ? 100 : 1000;
/** How long after a request ended, in seconds, one the server hasn't got never arrived: it can still be at it before. */
export const SURE = 10;
/** Until when each request, by its own ID, can still be on its way: as long as it's asked, and a while after. */
const until = new Map<string, number>();
export const onItsWay = (request: string) => Date.now() < (until.get(request) ?? 0);

/** `send`, a request's, on its way till it's over. */
export async function sending<T>(request: string, send: () => Promise<T>): Promise<T> {
  until.set(request, Infinity);
  try {
    return await send();
  } finally {
    until.set(request, Date.now() + SURE * SECOND);
    setTimeout(() => until.delete(request), SURE * SECOND).unref();
  }
}

/**
 * How a request fails that never reached the server: its address not found, or no connection made. Only as it connects: one that's
 * open can drop with the same codes (`read ENETDOWN`) once the request has gone.
 */
const NEVER_LEFT = /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|UND_ERR_CONNECT_TIMEOUT|connect (?:ENETUNREACH|EHOSTUNREACH|ENETDOWN|EHOSTDOWN|ETIMEDOUT))\b/;
/** The server said something: what was asked, or its own error, which has a code (a gateway's has none). */
const answered = ({ error }: { error: { code: string } | null }) => error === null || !!error.code;
/** Before it's asked again: a connection that dropped can be back. */
const AGAIN_MS = 1000;

/**
 * What the server says to `ask`; with no answer, asked once more, but if it's been stopped meanwhile (`signal`). It's the same
 * request (its request_id), so what it asks is never done twice. One that never left says so: it isn't in doubt.
 */
export async function answerTo<T>(ask: () => PromiseLike<PostgrestSingleResponse<T>>, signal: AbortSignal): Promise<PostgrestSingleResponse<T>> {
  const first = await ask();
  if (answered(first)) return first;
  const tries = [first];
  if (await delay(AGAIN_MS, true, { signal }).catch(() => false)) {
    const again = await ask();
    if (answered(again)) return again;
    tries.push(again);
  }
  if (tries.every(({ error }) => NEVER_LEFT.test(error?.details ?? ""))) throw new NeverLeft("Void couldn’t reach its servers, so this wasn’t sent. It’s safe to send again.");
  throw new Unanswered();
}
