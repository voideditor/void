import type { UIMessage } from "ai";
import { fromApp, userCall } from "../shared/spec";
import type { Message, OutgoingMessage, RemoteChat } from "../shared/types";
import { ok, type Cloud } from "./account";
import { sharedChatHistory } from "./agent/plainChatHistory";
import { agentSource } from "./cloudRows";
import type { Session } from "./cloudSync";
import { trimmed } from "./sharedTranscript";

/** Legacy mode detection needs the old tags. Only fresh display parts reach the renderer. */
const isPart = (p: unknown): p is UIMessage["parts"][number] =>
  typeof p === "object" && p !== null && "type" in p && typeof p.type === "string" && (p.type !== "text" || ("text" in p && typeof p.text === "string"));

function visibleHistory(chat: Pick<RemoteChat, "kind"> & { mode: RemoteChat["mode"] | null }, raw: Message[]) {
  const { mode, messages } = chat.mode === "chat" || chat.mode === "spec"
    ? { mode: chat.kind === "manager" ? chat.mode : "chat" as const, messages: raw }
    : sharedChatHistory(chat.kind, raw);
  const visible = messages.flatMap((m) => {
    if (m.app || (m.role === "user" && !m.sender && !m.viaChat && fromApp(userCall(m.text)))) return [];
    const parts = trimmed(m.parts, m.role, mode);
    if (!parts.length) return [];
    const text = parts.map((p) => p.text).join("");
    return [{ ...m, text, parts, ...(parts[0]?.voidFinished && { finished: true as const }) }];
  });
  return { mode: mode ?? "chat", messages: visible };
}

export async function chatsOf(session: Session | null, taskId: string, names: Map<string, string>): Promise<RemoteChat[]> {
  if (!session) return [];
  const { client } = session;
  const chats = ok(await client.from("task_chats").select("id, kind, ordinal, title, conversation_id, mode").eq("task_id", taskId).order("ordinal"));
  if (chats.length === 0) return [];
  const [rows, outgoing] = await Promise.all([
    transcript(client, chats.map((c) => c.id)),
    requestHistory(session, { taskId }, names),
  ]);
  const saved = new Set(rows.map((r) => r.id));
  const outbox = outgoing.filter((r) => !saved.has(r.id));
  const messageOf = (r: (typeof rows)[number]): Message => {
    const parts = (Array.isArray(r.parts) ? r.parts : []).filter(isPart);
    const text = parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
    return {
      id: r.id, role: r.role === "user" || r.role === "app" ? "user" : "assistant", text, parts, createdAt: Date.parse(r.created_at),
      ...(r.sender_id && { sender: { id: r.sender_id, name: names.get(r.sender_id) ?? "Teammate" } }),
      ...(r.inbox_id && { inboxId: r.inbox_id }), ...((r.is_app || r.role === "app") && { app: true }),
      ...(r.role === "user" && agentSource(r)),
    };
  };
  return chats.map(({ conversation_id, ...chat }) => {
    const history = rows.filter((r) => r.chat_id === chat.id && (r.role === "user" || r.role === "assistant"));
    const last = history.at(-1);
    return {
      ...chat,
      ...visibleHistory(chat, history.map(messageOf)),
      streaming: last?.role === "assistant" && !last.done,
      outbox: outbox.filter((r) => r.chat_id === chat.id && r.conversation_id === (conversation_id ?? chat.id)),
    };
  });
}

/** Only the sender sees an outgoing request. A decline is visible in the shared chat, never in the model's history.
 * The host loads declines for the open conversation only, keeping the device-wide inbox limited to work still pending. */
export async function requestHistory(session: Session | null, scope: { taskId: string } | { chatId: string; conversation: string }, names: Map<string, string>) {
  const history: (OutgoingMessage & { chat_id: string; conversation_id: string })[] = [];
  if (!session) return history;
  for (let start = 0; ; start += 1000) {
    // Read via_chat where available without requiring the new column for ordinary chat requests.
    const query = session.client.from("chat_inbox").select("*");
    const scoped = "taskId" in scope
      ? query.eq("task_id", scope.taskId).neq("status", "revoked").or(`sender_id.eq.${session.me.id},status.eq.declined`)
      : query.eq("chat_id", scope.chatId).eq("conversation_id", scope.conversation).eq("status", "declined");
    const rows = ok(await scoped.order("created_at").order("id").range(start, start + 999));
    for (const row of rows) {
      const { id, chat_id, conversation_id, text, status, sender_id } = row;
      if (status === "revoked" || (status !== "declined" && sender_id !== session.me.id)) continue;
      history.push({ id, chat_id, conversation_id, text, status, senderName: names.get(sender_id) ?? "Teammate", ...agentSource(row) });
    }
    if (rows.length < 1000) break;
  }
  return history.sort((a, b) => Number(b.status === "declined") - Number(a.status === "declined"));
}

async function transcript(client: Cloud, ids: string[]) {
  const page = async (from: number) => ok(await client.from("messages").select("*")
    .in("chat_id", ids).order("seq").order("chat_id").range(from, from + 999));
  const rows = await page(0);
  while (rows.length && rows.length % 1000 === 0) {
    const more = await page(rows.length);
    rows.push(...more);
    if (more.length < 1000) break;
  }
  return rows;
}
