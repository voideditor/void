import type { FileUIPart, UIMessage } from "ai";
import { useMemo, useRef, useState } from "react";
import { userMessage } from "../shared/newChat";
import { savedLog } from "../shared/specState";
import type { Message, Steer, Thread } from "../shared/types";
import { errorMessage } from "./api";
import { shownIds } from "./Steers";

type Outgoing = { kind: "chat" | "spec"; message: Message } | { kind: "steer"; message: Steer };
type Write = { id: string; text: string; files: FileUIPart[]; done: Promise<void> };

/** A steer can arrive in the live reply before its save has reached the renderer. Hand off each preview by ID. */
function unseen(outgoing: Outgoing[], thread: Thread, messages: UIMessage[]) {
  if (!outgoing.length) return outgoing;
  const shown = shownIds(messages);
  const saved = new Set(thread.messages.map((m) => m.id));
  for (const steer of thread.steers ?? []) saved.add(steer.id);
  return outgoing.filter(({ kind, message }) => {
    if (kind === "chat") return !shown.has(message.id);
    if (saved.has(message.id)) return false;
    // Spec builds items from the thread, even after receiving an SDK steering part.
    return kind === "spec" || !shown.has(message.id);
  });
}

/** Only the view gets the pending messages. The agent still gets its input from the saved thread. */
function preview(thread: Thread, messages: UIMessage[], pending: Outgoing[]) {
  if (!pending.length) return { thread, messages };
  const steers: Steer[] = [];
  const sent: Message[] = [];
  const chat: Message[] = [];
  for (const { kind, message } of pending) {
    if (kind === "steer") steers.push(message);
    else {
      if (!thread.messages.some((m) => m.id === message.id)) sent.push(message);
      if (kind === "chat") chat.push(message);
    }
  }
  return {
    thread: {
      ...thread,
      ...(steers.length > 0 && { steers: [...(thread.steers ?? []), ...steers] }),
      ...(sent.length > 0 && { messages: [...thread.messages, ...sent] }),
    },
    messages: chat.length ? [...messages, ...savedLog(chat)] : messages,
  };
}

/** Show each submission immediately. Serialize just the saves so a follow-up cannot overtake the message before it. */
export function useDraft(thread: Thread, messages: UIMessage[]) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const writes = useRef<Write[]>([]);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const pending = useMemo(() => unseen(outgoing, thread, messages), [outgoing, thread, messages]);
  if (pending.length !== outgoing.length) setOutgoing(pending);
  const shown = useMemo(() => preview(thread, messages, pending), [thread, messages, pending]);

  const sending = async (send: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      const previous = writes.current.at(-1);
      if (previous) await previous.done;
      await send();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (typed: string, kind: Outgoing["kind"], save: (id: string, sent: string) => Promise<void>) => {
    const id = crypto.randomUUID();
    const createdAt = Date.now();
    let next: Outgoing;
    try {
      next = kind === "steer"
        ? { kind, message: { id, text: typed, files, createdAt } }
        : { kind, message: userMessage({ id, typed, files, createdAt }, shown.thread.messages, thread.mode) };
    } catch (err) {
      // Spec can reject an action before there's a write to roll back. Keep the draft intact.
      setError(errorMessage(err));
      throw err;
    }
    setOutgoing((all) => [...all, next]);
    setSaving(true);
    setError(null);
    setText("");
    setFiles([]);

    // If one write fails, its successors never start. Restore that entire suffix in the original order.
    const waiting = writes.current;
    const previous = waiting.at(-1)?.done ?? Promise.resolve();
    const done = previous.then(() => save(id, kind === "chat" ? next.message.text : typed));
    waiting.push({ id, text: text || typed, files, done });
    try {
      await done;
      waiting.shift();
    } catch (err) {
      if (waiting[0]?.id === id) {
        const failed = waiting.splice(0);
        const ids = new Set(failed.map((w) => w.id));
        setOutgoing((all) => all.filter((o) => !ids.has(o.message.id)));
        setText((current) => [...failed.map((w) => w.text), current].filter(Boolean).join("\n"));
        setFiles((current) => [...failed.flatMap((w) => w.files), ...current]);
        setError(errorMessage(err));
      }
      throw err;
    } finally {
      if (!waiting.length) setSaving(false);
    }
  };

  const remove = (file: FileUIPart) => setFiles((current) => current.filter((f) => f !== file));
  const attach = (added: FileUIPart[]) => setFiles((current) => [...current, ...added]);
  const composer = { text, onTextChange: setText, busy, saving, allowWhileSaving: true, error, onClearError: () => setError(null), files, onRemoveFile: remove, onAttach: attach, onError: setError };
  const savingSteer: ReadonlySet<string> = useMemo(() => new Set(pending.filter((o) => o.kind === "steer").map((o) => o.message.id)), [pending]);
  const sendingMessage = pending.some((o) => o.kind !== "steer");
  return { composer, busy: busy || saving, files, setText, setFiles, sending, submit, shown, savingSteer, sendingMessage };
}
