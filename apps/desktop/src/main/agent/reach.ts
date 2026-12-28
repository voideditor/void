import { z } from "zod";
import { isAgent, isWithin, lookup } from "../../shared/sessions";
import { isAside, isHiddenChat, type ThreadHead } from "../../shared/types";
import { currentSender } from "../origin";
import { checkOwn, sessionOf } from "../sessions";
import type { Store } from "../store";
import type { ToolContext } from "./context";
import { NOT_ASKED, WROTE_INSTEAD } from "./user";

/**
 * Whom an agent's tools can change (docs/design.md, Agents; the user's call, Dec 27: "any session should be able to propose it for any
 * other session, but only ask for sessions that arent themselves or their sub(or subsub etc)session"): its own session and those under
 * it, at any depth, without asking; any other of the user's on this computer, the user deciding on a card. Never a teammate's.
 */

/** Which session, in the tools that take one. */
export const SESSION = z.string().trim().min(1).optional().describe("Which session: its id from list_agents or list_chats, or the name of one under you. Leave it out for this session.");
/** Why, on the card, in the tools that may ask. */
export const REASON = z.string().trim().min(1).max(500).optional().describe("Why, in one short sentence. The user reads this when they're asked, so give it for any session that isn't you or under you.");

/** A session the tools can change; `own`: its agent's own or one under it, so nobody's asked. */
export type Reached = { chat: ThreadHead; own: boolean };

/**
 * The session named: by its id, any of the user's here; by its name, one under this one; none, this one (a side chat's, the one it's
 * beside, which it's never itself: always asked about).
 */
export async function sessionFor(ctx: Pick<ToolContext, "threadId">, store: Store, named?: string): Promise<Reached> {
  const me: ThreadHead = await store.need(ctx.threadId);
  if (named === undefined) return isAside(me) ? { chat: await sessionOf(store, me), own: false } : { chat: me, own: true };
  const threads: ThreadHead[] = await store.threads();
  const byId = lookup(threads);
  const under = threads.filter((t) => isAgent(t) && !t.archivedAt && t.id !== me.id && t.title === named && isWithin(t, me.id, byId));
  if (under.length > 1) throw new Error(`More than one session under you is called ${named}: use its id from list_agents.`);
  const chat = byId(named.toLowerCase()) ?? under[0];
  if (!chat) throw new Error("No session on this computer has that id, and none under you has that name. Check list_agents or list_chats.");
  if (isAside(chat) || isHiddenChat(chat)) throw new Error(`“${chat.title}” isn't a session.`);
  checkOwn(chat, await currentSender());
  return { chat, own: !isAside(me) && isWithin(chat, me.id, byId) };
}

type Request = Parameters<ToolContext["ask"]>[1];
/** Not done, and why: not shown (the user had written meanwhile), or skipped. */
type Declined = { shown: false; note: string } | { skipped: true; note: string };

/** Asks the user on a card: null, they said yes; else what its tool answers. Its `reason` given, as the card says it. */
export async function declined(ctx: ToolContext, toolCallId: string, reason: string | undefined, request: (reason: string) => Request): Promise<Declined | null> {
  if (reason === undefined) throw new Error("The user is asked about this one, so give a reason.");
  if (ctx.signal.aborted || (await ctx.unread?.())) return { shown: false, note: NOT_ASKED };
  const answer = await ctx.ask(toolCallId, request(reason));
  if (answer === true) return null;
  return { skipped: true, note: answer === false ? WROTE_INSTEAD : "The user skipped this. Don't ask again unless they bring it up." };
}
