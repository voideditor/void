import type { FileUIPart, UIMessage } from "ai";
import { useMemo, useRef, useState, type SetStateAction } from "react";
import { savedLog } from "../shared/messages";
import { extendPrompt, joinedText, queueSteer, unansweredPrompt, userMessage } from "../shared/newChat";
import type { AppState, Message, Steer, Thread } from "../shared/types";
import { errorMessage } from "./api";
import { draftOf, setDraft, useDraftOf } from "./composerDrafts";
import { queryClient, stateKey } from "./queries";
import { shownIds } from "./Steers";

type Outgoing = { kind: "chat"; message: Message } | { kind: "steer"; message: Steer; appendTo: string | undefined };
type Write = { id: string; text: string; files: FileUIPart[]; done: Promise<void> };
/** Saves a message shown by its ID, as `sent`. */
type Save = (id: string, sent: string) => Promise<void>;

/** A steer can arrive in the live reply before its save has reached the renderer. Hand off each preview by ID. */
function unseen(outgoing: Outgoing[], thread: Thread, messages: UIMessage[]) {
  if (!outgoing.length) return outgoing;
  const shown = shownIds(messages);
  const saved = new Set(thread.messages.map((m) => m.id));
  for (const steer of thread.steers ?? []) saved.add(steer.id);
  // Writes run in order. A combined save has only the newest ID, but acknowledges every earlier write too.
  let through = 0;
  for (const [i, { kind, message }] of outgoing.entries()) {
    if (shown.has(message.id) || (kind === "steer" && saved.has(message.id))) through = i + 1;
  }
  return outgoing.slice(through);
}

/** Only the view gets the pending messages. Mirror the same joins as the store, even while an earlier save is pending. */
function preview(saved: Thread, received: UIMessage[], pending: Outgoing[]) {
  if (!pending.length) return { thread: saved, messages: received };
  const thread = { ...saved, messages: saved.messages.slice() };
  const messages = received.slice();
  for (const item of pending) {
    if (item.kind === "chat") {
      const { message } = item;
      if (!thread.messages.some((m) => m.id === message.id)) thread.messages.push(message);
      messages.push(...savedLog([message]));
      continue;
    }
    const prompt = item.appendTo && unansweredPrompt(thread, messages.at(-1));
    if (prompt && prompt.id === item.appendTo && (thread.making || prompt.sender?.id === item.message.sender?.id)) {
      const combined = extendPrompt(prompt, item.message);
      thread.messages[thread.messages.length - 1] = combined;
      const at = messages.findIndex((m) => m.id === prompt.id);
      if (at >= 0) messages.length = at;
      messages.push(...savedLog([combined]));
    } else {
      thread.steers = queueSteer(thread.steers ?? [], item.message);
    }
  }
  return { thread, messages };
}

/**
 * What's in a chat's input box, kept as it changes (composerDrafts.ts): as it was left when it's shown again, a restart before
 * too. Set as useState's are, given what it is or how it changes.
 */
function useStoredDraft(key: string) {
  const { text, files } = useDraftOf(key);
  const setters = useMemo(() => ({
    setText: (next: SetStateAction<string>) => setDraft(key, { text: typeof next === "function" ? next(draftOf(key).text) : next }),
    setFiles: (next: SetStateAction<FileUIPart[]>) => setDraft(key, { files: typeof next === "function" ? next(draftOf(key).files) : next }),
  }), [key]);
  return { text, files, ...setters };
}

/** Show each submission immediately. Serialize just the saves so a follow-up cannot overtake the message before it. */
export function useDraft(thread: Thread, received: UIMessage[]) {
  // A prompt replaced or recalled in main can outlive its save briefly in the old SDK stream.
  const last = received.at(-1);
  const prompt = last?.role === "assistant" ? received.at(-2) : last;
  const removed = useMemo(() => prompt?.role === "user" && !thread.messages.some((m) => m.id === prompt.id), [thread.messages, prompt]);
  const messages = useMemo(() => removed ? savedLog(thread.messages) : received, [received, removed, thread.messages]);
  const { text, files, setText, setFiles } = useStoredDraft(thread.id);
  const [focusEnd, setFocusEnd] = useState(0);
  const restoreInput = (words: string, attached: FileUIPart[] = []) => {
    setText((current) => joinedText(words, current));
    setFiles((current) => [...attached, ...current]);
    setFocusEnd((n) => n + 1);
  };
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const writes = useRef<Write[]>([]);
  const [outgoing, setOutgoing] = useState<Outgoing[]>([]);
  const pending = useMemo(() => unseen(outgoing, thread, messages), [outgoing, thread, messages]);
  if (pending.length !== outgoing.length) setOutgoing(pending);
  const shown = useMemo(() => preview(thread, messages, pending), [thread, messages, pending]);

  const sending = async <T>(send: () => Promise<T>): Promise<T> => {
    setBusy(true);
    setError(null);
    try {
      const previous = writes.current.at(-1);
      if (previous) await previous.done;
      return await send();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(false);
    }
  };
  /** `typed` and its files (`sent`) shown at once and saved (`save`) after the writes before; failed, `back` goes back in the box. */
  const write = async ({ typed, sent, back }: { typed: string; sent: FileUIPart[]; back: string }, kind: Outgoing["kind"], save: Save, appendTo?: string) => {
    const id = crypto.randomUUID();
    const state = queryClient.getQueryData<AppState>(stateKey);
    const sender = state?.cloud.me ?? (state?.accountId === thread.creator?.id ? thread.creator : undefined);
    const source = { id, files: sent, createdAt: Date.now(), ...(sender && { sender }) };
    const next: Outgoing = kind === "steer"
      ? { kind, appendTo, message: { ...source, text: typed } }
      : { kind, message: userMessage({ ...source, typed }) };
    setOutgoing((all) => [...all, next]);
    setSaving(true);
    setError(null);

    // If one write fails, its successors never start. Restore that entire suffix in the original order.
    const waiting = writes.current;
    const previous = waiting.at(-1)?.done ?? Promise.resolve();
    const done = previous.then(() => save(id, typed));
    waiting.push({ id, text: back, files: sent, done });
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
  /** What's typed, with the box's files, the box emptied. */
  const submit = (typed: string, kind: Outgoing["kind"], save: Save, appendTo?: string) => {
    setText("");
    setFiles([]);
    return write({ typed, sent: files, back: text || typed }, kind, save, appendTo);
  };
  /** The app's words for the user (a branch picked under the box: ChatBranch), sent alone: what's in the box left as it is. */
  const say = (typed: string, kind: Outgoing["kind"], save: Save, appendTo?: string) => write({ typed, sent: [], back: typed }, kind, save, appendTo);

  const remove = (file: FileUIPart) => setFiles((current) => current.filter((f) => f !== file));
  const attach = (added: FileUIPart[]) => setFiles((current) => [...current, ...added]);
  const composer = { text, onTextChange: setText, focusEnd, busy, saving, allowWhileSaving: true, error, onClearError: () => setError(null), files, onRemoveFile: remove, onAttach: attach, onError: setError };
  const savingSteer: ReadonlySet<string> = useMemo(() => new Set(pending.filter((o) => o.kind === "steer").map((o) => o.message.id)), [pending]);
  const sendingMessage = pending.some((o) => o.kind === "chat" || o.appendTo);
  return { composer, busy: busy || saving, files, setText, restoreInput, sending, submit, say, shown, savingSteer, sendingMessage };
}
