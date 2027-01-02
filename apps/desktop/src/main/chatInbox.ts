import { REALTIME_SUBSCRIBE_STATES, type PostgrestSingleResponse, type RealtimeChannel } from "@supabase/supabase-js";
import { app } from "electron";
import { randomUUID } from "node:crypto";
import { placeOf } from "../shared/teams";
import type { TeammateRequest, ThreadHead } from "../shared/types";
import { currentAccount, ok, profileMessages, teammateMessages } from "./account";
import { messageOf } from "./cli-agents/types";
import { agentSource, editOf, type InboxRow } from "./cloudRows";
import { afterProjectCutoff, availableWorktree, hostedHere, sharedTasks, why, type Session } from "./cloudSync";
import { appWindow, emit, type Handlers } from "./ipc";
import { store } from "./data";
import { oneAtATime } from "./layout";
import { notifyWaiting } from "./notify";
import { answerTo, NeverLeft, onItsWay, sending as underWay, stoppedAfter, stoppedBefore, Unanswered, UNCONFIRMED, type SendEnd } from "./sendAnswer";
import { sharedChat, teamRecipient } from "./teamChats";
import { deliverTeammateMessage } from "./threads";

// One inbox per device, across teams. Realtime is a wake-up signal. Read the actual requests as
// the signed-in account, including after reconnect or sleep. The selected team is only a view.
type Host = Session & { device: string };
type Pending = { row: InboxRow; request: TeammateRequest };
type Decision = "auto" | "accept" | "decline" | "deliver";
let host: Host | null = null;
let channel: RealtimeChannel | undefined;
let waiting: Pending[] = [];
let refreshing = false;
let dirty = false;
const inOrder = oneAtATime();

export const teammateRequests = () => waiting.map((p) => p.request);

function show(items: Pending[]): void {
  const before = waiting;
  waiting = items;
  if (JSON.stringify(items) === JSON.stringify(before)) return;
  emit("state:changed");
  // One edited as it waits here isn't a new one.
  const fresh = items.find((p) => !before.some(({ request }) => placeOf(request) === placeOf(p.request)))?.request;
  if (fresh) notifyWaiting({ chatId: fresh.chatId, requestId: placeOf(fresh) }, fresh.chatTitle,
    fresh.viaChat ? `${fresh.senderName} sent a message via another chat` : `${fresh.senderName} sent a chat request`);
}

export function followInbox(session: Session | null): void {
  host = null;
  show([]);
  if (channel) void channel.unsubscribe();
  channel = undefined;
  if (!session?.device) return;
  const device = session.device;
  const s = { ...session, device };
  host = s;
  channel = s.client.channel(`chat-inbox:${device}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "chat_inbox", filter: `device_id=eq.${device}` }, refreshInbox)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chat_inbox", filter: `sender_id=eq.${s.me.id}` }, ({ new: row }) => {
      if (host === s && row.status !== "pending" && typeof row.id === "string") replacing.get(row.id)?.();
      if (host !== s || !row.via_chat) return;
      // By its request too: one whose answer was lost is known by that alone.
      for (const id of [row.id, row.request_id]) if (typeof id === "string") emit("cloud:receipt-changed", s.me.id, id);
    })
    .subscribe((status) => {
      if (status !== REALTIME_SUBSCRIBE_STATES.SUBSCRIBED || host !== s) return;
      refreshInbox();
      emit("cloud:receipt-changed", s.me.id, null);
    });
  refreshInbox();
}

// A burst of events while delivering, or while reading a snapshot, needs just one more read.
export function refreshInbox(): void {
  if (!host) return;
  dirty = true;
  if (refreshing) return;
  refreshing = true;
  void inOrder(async () => {
    dirty = false;
    if (host) await readInbox(host);
  }).catch((err: unknown) => console.error("Couldn’t check chat requests:", why(err))).finally(() => {
    refreshing = false;
    if (dirty) refreshInbox();
  });
}

function matches(thread: ThreadHead, row: InboxRow, s: Host): boolean {
  if (host !== s || thread.archivedAt || thread.id !== row.chat_id || row.device_id !== s.device || row.owner_id !== s.me.id) return false;
  if (thread.unassigned || !hostedHere(s, thread)) return false;
  if (thread.teamId && thread.teamId !== row.org_id) return false;
  return (thread.conversationId ?? thread.id) === row.conversation_id;
}

/**
 * Resolve the same local managers and agents the host publishes: the chat it was sent to, in the task it's in here now, as one
 * that's moved is still in the one it left in the cloud till it's sent (cloudSync.ts). Reuse the check inside the serialized write.
 */
function target(tasks: Awaited<ReturnType<typeof sharedTasks>>, row: InboxRow, s: Host) {
  const task = tasks.find(({ root, agents }) => root.teamId === row.org_id && [root, ...agents].some((t) => t.id === row.chat_id));
  if (!task || task.root.unassigned || !hostedHere(s, task.root)) return;
  const valid = (thread: ThreadHead) => {
    if (!matches(thread, row, s) || (thread.id === task.root.id && thread.visibility !== "shared")) return false;
    if (!row.via_chat) return true;
    if (thread.projectId !== task.project.id || thread.readOnly) return false;
    return afterProjectCutoff(task, row.org_id, thread) && availableWorktree(thread.worktreePath ? thread : task.root, task.layout);
  };
  const chat = [task.root, ...task.agents].find(valid);
  return chat && { chat, valid };
}

/** A request answered too late: answered already, revoked, or edited. */
class NotPending extends Error {}

async function respond(s: Host, row: InboxRow, decision: Decision): Promise<void> {
  if (s !== host) throw new Error("Your account changed.");
  const response = await s.client.rpc("respond_chat_message", { request_id: row.id, device: s.device, decision });
  if (response.error?.code === "22023") throw new NotPending("This message is no longer pending.");
  ok(response);
}

/** An accepted row survives a crash. The local write checks the same id in messages and queued steers. */
async function deliver(s: Host, item: Pending, decision: "auto" | "accept"): Promise<void> {
  const { row, request } = item;
  await respond(s, row, decision);
  const [tasks, account] = await Promise.all([store.threads().then(sharedTasks), currentAccount()]);
  const destination = target(tasks, row, s);
  if (account?.id !== s.me.id || !destination) throw new Error("This chat is no longer shared on this device.");
  await deliverTeammateMessage({
    threadId: row.chat_id,
    text: row.text,
    inboxId: row.id,
    sender: { id: row.sender_id, name: request.senderName },
    ...agentSource(row),
    valid: destination.valid,
  });
  await respond(s, row, "deliver");
}

async function incoming(s: Host): Promise<InboxRow[]> {
  const rows: InboxRow[] = [];
  for (;;) {
    const page = ok(await s.client.from("chat_inbox").select("*").eq("device_id", s.device).in("status", ["pending", "accepted"])
      .order("created_at").order("id").range(rows.length, rows.length + 999));
    rows.push(...page);
    if (page.length < 1000 || s !== host) return rows;
  }
}

async function readInbox(s: Host): Promise<void> {
  const rows = await incoming(s);
  if (host !== s) return;
  if (!rows.length) return show([]);
  const tasks = await store.threads().then(sharedTasks);
  const names = new Map<string, Map<string, string>>();
  const next: Pending[] = [];
  for (const row of rows) {
    const destination = target(tasks, row, s);
    if (!destination || (row.sender_id === s.me.id && !row.via_chat)) continue;
    const { chat } = destination;
    if (!names.has(row.org_id)) {
      const members = ok(await s.client.rpc("org_members_of", { org: row.org_id }));
      names.set(row.org_id, new Map(members.map((person) => [person.user_id, person.display_name || (person.user_id === s.me.id ? s.me.name : "Teammate")])));
    }
    const senderName = names.get(row.org_id)?.get(row.sender_id);
    if (!senderName || host !== s) continue;
    const request: TeammateRequest = {
      id: row.id, chatId: chat.id, chatTitle: chat.title, teamId: row.org_id, senderName, text: row.text,
      ...agentSource(row), ...editOf(row),
    };
    const item = { row, request };
    if (await needsReview(s, item)) next.push(item);
  }
  if (s === host) show(next);
}

async function needsReview(s: Host, item: Pending): Promise<boolean> {
  const accepted = item.row.status === "accepted";
  // The server permits auto for our own chats even on Ask. A stale route mustn't prompt us to accept our own message.
  const teammate = !accepted && item.row.sender_id !== s.me.id;
  if (teammate && !item.row.auto_send) return true;
  // replyTo asks the window to start streaming. Wait for a window on Macs with the last window closed.
  const window = appWindow();
  if (!window || window.webContents.isLoadingMainFrame()) return false;
  try {
    await deliver(s, item, accepted ? "accept" : "auto");
  } catch (err) {
    // Switching back to Ask also protects messages sent when immediate delivery was on.
    if (teammate && err instanceof Error && "code" in err && err.code === "42501") return true;
    console.error("Couldn’t deliver a teammate message:", why(err));
  }
  return false;
}

function messageBody(text: string) {
  const body = text.trim();
  if (!body || body.length > 16000) throw new Error("Send a message of up to 16,000 characters.");
  return body;
}

/** Recheck visibility after approval. Share no local title or private identifier, even if cloud sync is behind. */
async function sharedSource(s: Host, teamId: string, source: ThreadHead) {
  const tasks = await store.threads().then(sharedTasks);
  for (const task of tasks) {
    if ((task.root.teamId ?? s.current) !== teamId || !hostedHere(s, task.root)) continue;
    const chat = [task.root, ...task.agents].find((t) => t.id === source.id);
    if (!chat || chat.conversationId !== source.conversationId || (chat.teamId && chat.teamId !== teamId)) continue;
    if (hostedHere(s, chat) && afterProjectCutoff(task, teamId, chat)) {
      return { source_chat: chat.id, source_conversation: chat.conversationId ?? chat.id };
    }
  }
  return null;
}

/**
 * `held`: whether the user must allow it whatever their setting (a chat that can't message unasked: agent/messageChat.ts
 * senderFor), read just before it's asked or sent. `replaces`: the message still waiting that this one goes instead of;
 * `putAway`, its card taken down, as that one's answered meanwhile. `ends`, told how it ends if its
 * turn's stopped now: not sent, till it leaves.
 */
type Sending = { source: ThreadHead; signal: AbortSignal; held?: () => Promise<boolean>; replaces?: string | undefined; putAway?: () => void; ends?: (end: (stopped: string) => SendEnd) => void };

/** The cards up to replace a message, by its ID: what takes each down once its recipient answers it. */
const replacing = new Map<string, () => void>();

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

const RECEIPT = { pending: "requested", accepted: "sent", delivered: "sent", declined: "declined", revoked: "revoked" } as const;

/** A message sent, by its ID, or by its request's, all that's known of one whose answer was lost (Unanswered). */
const sentAs = (inboxId: string) => `id.eq.${inboxId},request_id.eq.${inboxId}`;

async function receiptOf(s: Host, inboxId: string) {
  const row = ok(await s.client.from("chat_inbox").select("id, chat_id, status, text")
    .or(sentAs(inboxId)).eq("sender_id", s.me.id).eq("via_chat", true).maybeSingle());
  if (s !== host) throw new Error("Your account changed.");
  if (!row && onItsWay(inboxId.toLowerCase())) throw new Error("That message may still be on its way, so Void can’t tell yet whether it was sent. Check it again in a little while, and don’t send it again till then.");
  if (!row) throw new Error("Void couldn’t find that message. If it came back unconfirmed in the last few minutes, it was never sent, so you can send it again, and if it was to replace a message, that one wasn’t replaced. Otherwise, its chat may not be shared any more.");
  return { inboxId: row.id, id: row.chat_id, status: RECEIPT[row.status], text: row.text };
}

/** The version of the message `inboxId` that's there now: itself, or, replaced since, the one in its place, however many edits on. */
async function latestOf(s: Host, inboxId: string): Promise<string> {
  const { inboxId: own, status } = await receiptOf(s, inboxId);
  if (status !== "revoked") return own;
  const sent = () => s.client.from("chat_inbox").select("id, original_id").eq("sender_id", s.me.id);
  const old = await sent().eq("id", own).maybeSingle();
  // A database from before edits, which has no such column, knows of none: each is the message it is.
  if (old.error?.code === "42703") return own;
  const now = ok(await sent().eq("original_id", ok(old)?.original_id ?? own).neq("status", "revoked").limit(1).maybeSingle());
  return now?.id ?? own;
}

/**
 * Whether the message of a request (its own ID) to `chat` is on the server, as its call has it then. Null, it isn't, though the
 * chat can still be seen; undefined, that can't be told now.
 */
export async function arrivedAs(request: string, chat: string): Promise<{ status: "requested" | "queued"; inboxId: string } | null | undefined> {
  const s = host;
  if (!s) return undefined;
  const { data, error } = await s.client.from("chat_inbox").select("id, owner_id").eq("request_id", request).eq("sender_id", s.me.id).maybeSingle();
  if (error || s !== host) return undefined;
  if (data) return { status: data.owner_id === s.me.id ? "queued" : "requested", inboxId: data.id };
  if (onItsWay(request)) return undefined;
  const seen = await teamRecipient(s, chat).then(() => true, () => false);
  return seen ? null : undefined;
}

/** What became of a message an agent of this account's sent a teammate's chat (agent/messageChat.ts). */
export async function checkSent(inboxId: string) {
  if (!host) throw new Error("Connect to your team to check a message to a teammate's chat.");
  const s = host;
  const { id, status, inboxId: own } = await receiptOf(s, inboxId);
  // Its row in the chat never says less than its agent was just told, whichever ID it goes by.
  for (const known of new Set([inboxId, own])) emit("cloud:receipt-changed", s.me.id, known);
  return { id, status };
}

const SETTLED = {
  sent: "That message was already sent, so it can’t be changed. Send another one if it needs correcting.",
  declined: "That message was declined, so it can’t be changed.",
  revoked: "That message was already revoked. Send this one as a new message.",
};

/** The message `inboxId` still waiting in `chat`, by its words; else why it can't be replaced. */
async function needWaiting(s: Host, inboxId: string, chat: string): Promise<string> {
  const { id, status, text } = await receiptOf(s, inboxId);
  if (id !== chat) throw new Error("The message to replace was sent to a different chat.");
  if (status !== "requested") throw new Error(SETTLED[status]);
  return text;
}

const NO_ROOM = "This team has used its free messages, so the waiting message wasn’t replaced. It’s still waiting.";

/** At its limit, a free team couldn't send the one that replaces another, which is left waiting. */
async function needRoom(s: Host, teamId: string): Promise<void> {
  const seats = ok(await s.client.rpc("team_sync_limit", { org: teamId }));
  if (seats > 0) throw new Error(NO_ROOM);
}

type Approve = (recipient: { id: string; title: string; by: string; replaces?: string }) => Promise<boolean>;

/** Whether the user allows one in place of `inboxId`, its words on the card, which goes as that one's answered: then why, never a Reject. Theirs is heard at once. */
async function approveReplacing(s: Host, recipient: { id: string; title: string; by: string }, { inboxId, putAway, approve }: { inboxId: string; putAway: (() => void) | undefined; approve: Approve }): Promise<boolean> {
  const old = { answered: false };
  replacing.set(inboxId, () => {
    old.answered = true;
    putAway?.();
  });
  try {
    // Read as it's listened for, so an answer just before isn't missed.
    const replaces = await needWaiting(s, inboxId, recipient.id);
    if (await approve({ ...recipient, replaces })) return true;
    if (old.answered) await needWaiting(s, inboxId, recipient.id);
    return false;
  } finally {
    replacing.delete(inboxId);
  }
}

type Replacement = { inboxId: string; chat: string; teamId: string; bearer: string; signal: AbortSignal };

/**
 * The message `inboxId` replaced in one step (`swap`: supabase/migrations' edited_chat_requests), by a new request, never new
 * words in the old one, which its recipient could be accepting. Refused (answered by now, no free messages left, a send that
 * fails), the old one's left as it was. Null: a database from before that.
 */
async function replaceWaiting(s: Host, swap: () => PromiseLike<PostgrestSingleResponse<string>>, { inboxId, chat, signal }: Replacement): Promise<string | null> {
  const response = await answerTo(swap, signal).catch((err: unknown) => {
    throw err instanceof NeverLeft ? new Error("Void couldn’t reach its servers, so the waiting message wasn’t replaced. It’s still waiting.") : err;
  });
  const { error } = response;
  if (!error) {
    emit("cloud:receipt-changed", s.me.id, inboxId);
    return response.data;
  }
  if (error.code === "PGRST202") return null;
  if (error.code === "PT402") throw new Error(NO_ROOM);
  if (error.code === "22023") await needWaiting(s, inboxId, chat);
  // Denied (42501), it may be that the old one's chat is gone.
  throw new Error(`The waiting message wasn’t replaced.${error.code === "42501" ? "" : " It’s still waiting."} ${error.message}`);
}

/** As replaceWaiting, in two steps: revoked, then `sent`. The old one goes first, so they never have both; the server refuses if they've answered it. */
async function revokeThenSend(s: Host, sent: () => Promise<string>, { inboxId, chat, teamId, bearer, signal }: Replacement): Promise<string> {
  // Asked again: the team's last free message could have gone as the card was up. Stopped by now, nothing's revoked.
  await needRoom(s, teamId);
  signal.throwIfAborted();
  await revokeWaiting(s, inboxId, chat, bearer);
  return sent().catch((err: unknown) => {
    if (err instanceof Unanswered) throw err;
    throw new Error(`The earlier message was revoked, but this one wasn’t sent. To try again, send it as a new message. ${messageOf(err)}`);
  });
}

async function revokeWaiting(s: Host, inboxId: string, chat: string, bearer: string): Promise<void> {
  const revoked = await s.client.rpc("revoke_chat_message", { request_id: inboxId }).setHeader("Authorization", bearer);
  if (revoked.error?.code === "22023") await needWaiting(s, inboxId, chat);
  ok(revoked);
  emit("cloud:receipt-changed", s.me.id, inboxId);
}

/** The recipient’s inbox applies the same rules to a teammate and their AI. */
export async function sendRemoteChat(
  id: string, message: string, approve: Approve,
  sending: Sending,
): Promise<{ id: string; title: string; status: "sent" | "queued" | "requested" | "declined" | "unconfirmed"; by?: string; inboxId?: string; replaces?: string; note?: string }> {
  const { signal } = sending;
  signal.throwIfAborted();
  const s = host;
  if (!s) throw new Error("Connect to your team to message a chat on another computer.");
  const body = messageBody(message);
  const recipient = await teamRecipient(s, id);
  const { id: chat, title, by, route } = recipient;
  const own = route.expected_owner === s.me.id;
  const to = { id: chat, title, ...(!own && { by }) };
  sending.ends?.(stoppedBefore(to, sending.replaces));
  const { putAway } = sending;
  // An agent can name an earlier version: the one it knows, or the one it was told of when a later one's answer was lost.
  const inboxId = sending.replaces && (await latestOf(s, sending.replaces));
  if (inboxId) {
    await needWaiting(s, inboxId, chat);
    await needRoom(s, recipient.teamId);
  }
  // Read the sender’s current choice for each teammate send. If it isn't available, ask.
  const permission = own ? "immediate" : await profileMessages(s.client, s.me.id, "outgoing_agent_messages").catch(() => "ask");
  const ask = permission !== "immediate" || (await sending.held?.()) === true;
  signal.throwIfAborted();
  if (s !== host) throw new Error("Your account changed.");
  const asked = () => (inboxId ? approveReplacing(s, { id: chat, title, by }, { inboxId, putAway, approve }) : approve({ id: chat, title, by }));
  if (ask && !(await asked())) return { id: chat, title, by, status: "declined" };

  // Neither sent nor not, to the user either: its row says Delivery unconfirmed (renderer/ChatMessage.tsx statusOf).
  // Its request's own ID finds it once the server can be asked (receiptOf), as the one the server gives it does.
  const request = randomUUID();
  /** The message it takes the place of in the same step, if it does: that one's as it was, should this never arrive. */
  let replaced: { replaces?: string } = {};
  const leaving = (replaces?: string) => {
    replaced = replaces ? { replaces } : {};
    sending.ends?.(stoppedAfter(to, request, replaces));
  };
  const sent = await underWay(request, () => sendApproved(s, recipient, { body, request_id: request, leaving }, { ...sending, replaces: inboxId })).catch((err: unknown) => {
    if (err instanceof Unanswered) return null;
    throw err;
  });
  if (sent === null) return { ...to, status: "unconfirmed", inboxId: request, ...replaced, note: UNCONFIRMED };
  return own ? { id: chat, title, status: "queued" } : { id: chat, title, by, status: "requested", inboxId: sent };
}

async function sendApproved(s: Host, { id: chat, teamId, route }: Awaited<ReturnType<typeof teamRecipient>>, { leaving, ...words }: { body: string; request_id: string; leaving: (replaces?: string) => void }, { source, signal, replaces }: Sending) {
  const origin = await sharedSource(s, teamId, source);
  // Supabase's client is shared between sign-ins. Pin the checked session to this request so even a
  // sign-in racing the client's asynchronous fetch cannot send the approved text under another account.
  const { session } = (await s.client.auth.getSession()).data;
  signal.throwIfAborted();
  if (s !== host || session?.user.id !== s.me.id) throw new Error("Your account changed.");
  const args = { chat, ...words, ...route };
  const bearer = `Bearer ${session.access_token}`;
  const send = (from: typeof origin) => {
    leaving();
    return s.client.rpc("send_chat_message", { ...args, ...from }).setHeader("Authorization", bearer);
  };
  const sent = async () => {
    let response = await answerTo(() => send(origin), signal);
    // Only a missing overload is safe to retry on an older server. Keep the same request and pinned route.
    if (origin && response.error?.code === "PGRST202" && s === host) {
      signal.throwIfAborted();
      response = await answerTo(() => send(null), signal);
    }
    if (response.error?.code === "PGRST202") throw new Error("This server doesn’t support sending messages from another chat yet.");
    return ok(response);
  };
  if (!replaces) return sent();
  const old = { inboxId: replaces, chat, teamId, bearer, signal };
  const swap = () => {
    leaving(replaces);
    return s.client.rpc("replace_chat_message", { ...args, ...origin, replaced: replaces }).setHeader("Authorization", bearer);
  };
  return (await replaceWaiting(s, swap, old)) ?? revokeThenSend(s, sent, old);
}

export function registerInbox(need: () => Session) {
  // Once it's stopped loading. As it finishes (did-finish-load) it still says it's loading for a moment, so what was read
  // meanwhile was put off till the next check, up to 30 s: 4 in 100 restarts on a busy Mac (Dec 25).
  app.on("browser-window-created", (_event, window) => window.webContents.on("did-stop-loading", refreshInbox));
  app.on("browser-window-focus", refreshInbox);
  // Recover even if a socket silently missed an event. The checks can exercise this without a socket.
  setInterval(refreshInbox, (process.argv.includes("--mock-ai") && Number(process.env.VOID_INBOX_EVERY_MS)) || 30_000);
  return {
    sharedChat,
    // A sender can have chats on several teams. Read only their own receipts, never a teammate's shared declines.
    messageReceipts: async (userId, ids) => {
      const s = host;
      if (!s || userId !== s.me.id || !ids.length || ids.length > 100 || !ids.every((id) => UUID.test(id))) return [];
      const rows = ok(await s.client.from("chat_inbox").select("id, request_id, chat_id, status")
        .eq("sender_id", userId).eq("via_chat", true).or(`id.in.(${ids.join()}),request_id.in.(${ids.join()})`));
      return s === host ? rows : [];
    },
    getTeammateMessages: (direction) => teammateMessages(direction),
    setTeammateMessages: async (value, direction = "incoming") => {
      if (!["ask", "immediate"].includes(value)) throw new Error("Unknown chat message setting.");
      const saved = await teammateMessages(direction, value);
      if (direction === "incoming") refreshInbox();
      return saved;
    },
    sendTeammateMessage: async (chatId, text, requestId) => {
      const body = messageBody(text);
      return ok(await need().client.rpc("send_chat_message", { chat: chatId, body, request_id: requestId }));
    },
    revokeTeammateMessage: async (id) => {
      ok(await need().client.rpc("revoke_chat_message", { request_id: id }));
    },
    respondTeammateMessage: (id, accept, place) => inOrder(async () => {
      const s = host;
      const item = waiting.find(({ row }) => row.id === id);
      try {
        if (!s || !item) throw new NotPending("This request is no longer available.");
        if (accept) await deliver(s, item, "accept");
        else await respond(s, item.row, "decline");
        if (s === host) show(waiting.filter((p) => p !== item));
      } catch (err) {
        // Gone, it may have been edited: what's waiting in its place now, read first. Failed any other way, it's back at once.
        if (s && err instanceof NotPending) {
          await readInbox(s).catch(() => {});
          if (waiting.some((p) => p.row.id !== id && placeOf(p.request) === place)) throw new Error("The request was edited. Read the new words, then answer.", { cause: err });
        }
        throw err;
      } finally {
        refreshInbox();
      }
    }),
  } satisfies Partial<Handlers>;
}
