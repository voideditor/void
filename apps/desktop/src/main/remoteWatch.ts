import { REALTIME_SUBSCRIBE_STATES, type RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import type { RemoteChat } from "../shared/types";
import type { Cloud } from "./account";

/** Postgres DELETEs can carry only a primary key. Keep ids for this open transcript so a
 * deletion of another task's messages doesn't cause a reload. During a read, a previously
 * unseen id may be about to become visible, so reconcile once more after that read. */
export function watchTranscript(client: Cloud, taskId: string, chatIds: string[], changed: () => void) {
  const channel = client.channel(`task:${taskId}`);
  const known = new Set(chatIds);
  let reads = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const notify = () => {
    if (closed) return;
    timer ??= setTimeout(() => {
      timer = undefined;
      changed();
    }, 60);
  };
  const deleted = (payload: RealtimePostgresChangesPayload<{ id: string }>) => {
    if (payload.eventType === "DELETE" && (reads || !payload.old.id || known.has(payload.old.id))) notify();
  };
  const update = (payload: RealtimePostgresChangesPayload<{ id: string }>) => {
    if (payload.eventType === "DELETE") return deleted(payload);
    known.add(payload.new.id);
    notify();
  };
  for (const id of chatIds) {
    channel.on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `chat_id=eq.${id}` }, update);
    // One that moves to another task is no match for this task's filter below: Postgres sends an update by the row as it is now.
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "task_chats", filter: `id=eq.${id}` }, update);
  }
  for (const table of ["task_chats", "chat_inbox"]) {
    channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `task_id=eq.${taskId}` }, update);
  }
  for (const table of ["messages", "task_chats", "chat_inbox"]) {
    channel.on("postgres_changes", { event: "DELETE", schema: "public", table }, deleted);
  }
  channel.subscribe((status) => {
    if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) notify();
  });
  const read = async (load: () => Promise<RemoteChat[]>) => {
    reads++;
    try {
      const chats = await load();
      for (const chat of chats) {
        known.add(chat.id);
        for (const message of chat.messages) known.add(message.id);
        for (const row of chat.outbox ?? []) known.add(row.id);
      }
      return chats;
    } finally {
      reads--;
    }
  };
  const stop = () => {
    closed = true;
    clearTimeout(timer);
    return channel.unsubscribe();
  };
  return { taskId, read, stop };
}
