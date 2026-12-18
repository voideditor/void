import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from "@supabase/supabase-js";
import { app } from "electron";
import type { TeammateRequest, Thread } from "../shared/types";
import { currentAccount, ok, teammateMessages } from "./account";
import type { InboxRow } from "./cloudRows";
import { hostedHere, sharedTasks, why, type Session } from "./cloudSync";
import { appWindow, emit, type Handlers } from "./ipc";
import { store } from "./data";
import { oneAtATime } from "./layout";
import { notifyWaiting } from "./notify";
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
  const fresh = items.find((p) => !before.some(({ row }) => row.id === p.row.id))?.request;
  if (fresh) notifyWaiting(appWindow(), { requestId: fresh.id }, fresh.chatTitle, `${fresh.senderName} sent a chat request`);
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
    .subscribe((status) => {
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED && host === s) refreshInbox();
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

function matches(thread: Thread, row: InboxRow, s: Host): boolean {
  if (host !== s || thread.archivedAt || thread.id !== row.chat_id || row.device_id !== s.device) return false;
  if (thread.unassigned || !hostedHere(s, thread)) return false;
  if (thread.teamId && thread.teamId !== row.org_id) return false;
  if (thread.id === row.task_id && thread.visibility !== "shared") return false;
  return (thread.conversationId ?? thread.id) === row.conversation_id;
}

/** Use exactly the same set of local managers and agents that the host publishes. */
function target(tasks: Awaited<ReturnType<typeof sharedTasks>>, row: InboxRow, s: Host): Thread | undefined {
  const task = tasks.find(({ root }) => root.id === row.task_id && root.teamId === row.org_id);
  if (!task || task.root.unassigned || !hostedHere(s, task.root)) return;
  return [task.root, ...task.agents].find((chat) => matches(chat, row, s));
}

async function respond(s: Host, row: InboxRow, decision: Decision): Promise<void> {
  if (s !== host) throw new Error("Your account changed.");
  const response = await s.client.rpc("respond_chat_message", { request_id: row.id, device: s.device, decision });
  if (response.error?.code === "22023") throw new Error("This message is no longer pending.");
  ok(response);
}

/** An accepted row survives a crash. The local write checks the same id in messages and queued steers. */
async function deliver(s: Host, item: Pending, decision: "auto" | "accept"): Promise<void> {
  const { row, request } = item;
  await respond(s, row, decision);
  const [tasks, account] = await Promise.all([store.threads().then(sharedTasks), currentAccount()]);
  if (account?.id !== s.me.id || !target(tasks, row, s)) throw new Error("This chat is no longer shared on this device.");
  await deliverTeammateMessage({
    threadId: row.chat_id,
    text: row.text,
    inboxId: row.id,
    sender: { id: row.sender_id, name: request.senderName },
    valid: (thread) => matches(thread, row, s),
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
    const chat = target(tasks, row, s);
    if (!chat || row.sender_id === s.me.id) continue;
    if (!names.has(row.org_id)) {
      const members = ok(await s.client.rpc("org_members_of", { org: row.org_id }));
      names.set(row.org_id, new Map(members.map((person) => [person.user_id, person.display_name || "Teammate"])));
    }
    const senderName = names.get(row.org_id)?.get(row.sender_id);
    if (!senderName || host !== s) continue;
    const request = { id: row.id, chatId: chat.id, chatTitle: chat.title, teamId: row.org_id, senderName, text: row.text };
    const item = { row, request };
    if (await needsReview(s, item)) next.push(item);
  }
  if (s === host) show(next);
}

async function needsReview(s: Host, item: Pending): Promise<boolean> {
  const accepted = item.row.status === "accepted";
  if (!accepted && !item.row.auto_send) return true;
  // replyTo asks the window to start streaming. Wait for a window on Macs with the last window closed.
  const window = appWindow();
  if (!window || window.webContents.isLoadingMainFrame()) return false;
  try {
    await deliver(s, item, accepted ? "accept" : "auto");
  } catch (err) {
    // Switching back to Ask also protects messages sent when immediate delivery was on.
    if (!accepted && err instanceof Error && "code" in err && err.code === "42501") return true;
    console.error("Couldn’t deliver a teammate message:", why(err));
  }
  return false;
}

export function registerInbox(need: () => Session) {
  app.on("browser-window-created", (_event, window) => window.webContents.on("did-finish-load", refreshInbox));
  app.on("browser-window-focus", refreshInbox);
  // Recover even if a socket silently missed an event. The checks can exercise this without a socket.
  setInterval(refreshInbox, (process.argv.includes("--mock-ai") && Number(process.env.VOID_INBOX_EVERY_MS)) || 30_000);
  return {
    getTeammateMessages: () => teammateMessages(),
    setTeammateMessages: async (value) => {
      if (!["ask", "immediate"].includes(value)) throw new Error("Unknown chat message setting.");
      const saved = await teammateMessages(value);
      refreshInbox();
      return saved;
    },
    sendTeammateMessage: async (chatId, text, requestId) => {
      const body = text.trim();
      if (!body || body.length > 16000) throw new Error("Send a message of up to 16,000 characters.");
      return ok(await need().client.rpc("send_chat_message", { chat: chatId, body, request_id: requestId }));
    },
    revokeTeammateMessage: async (id) => {
      ok(await need().client.rpc("revoke_chat_message", { request_id: id }));
    },
    respondTeammateMessage: (id, accept) => inOrder(async () => {
      const s = host;
      const item = waiting.find(({ row }) => row.id === id);
      if (!s || !item) throw new Error("This request is no longer available.");
      try {
        if (accept) await deliver(s, item, "accept");
        else await respond(s, item.row, "decline");
        if (s === host) show(waiting.filter((p) => p !== item));
      } finally {
        refreshInbox();
      }
    }),
  } satisfies Partial<Handlers>;
}
