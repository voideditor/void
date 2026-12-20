import type { FileUIPart, UIMessage } from "ai";
import { useMemo, useState } from "react";
import { userMessage } from "../shared/newChat";
import { savedLog } from "../shared/specState";
import type { Message, Steer, Thread } from "../shared/types";
import { errorMessage } from "./api";

type Outgoing = { kind: "chat" | "spec"; message: Message } | { kind: "steer"; message: Steer };

/** Chat view reads the SDK stream, Spec view and the queue read the thread. Keep the local copy until its reader has the same ID. */
function received(outgoing: Outgoing, thread: Thread, messages: UIMessage[]) {
  const same = (m: { id: string }) => m.id === outgoing.message.id;
  if (outgoing.kind === "chat") return messages.some(same);
  return thread.messages.some(same) || thread.steers?.some(same);
}

/** Only the view gets the pending message. The agent still gets its input from the saved thread. */
function preview(thread: Thread, messages: UIMessage[], outgoing: Outgoing | null) {
  if (!outgoing) return { thread, messages };
  if (outgoing.kind === "steer") {
    return { thread: { ...thread, steers: [...(thread.steers ?? []), outgoing.message] }, messages };
  }
  const { message, kind } = outgoing;
  const saved = thread.messages.some((m) => m.id === message.id);
  return {
    thread: saved ? thread : { ...thread, messages: [...thread.messages, message] },
    messages: kind === "chat" ? [...messages, ...savedLog([message])] : messages,
  };
}

/** Show each submission immediately. While it saves, the user can start the next draft, including dropping more files. */
export function useDraft(thread: Thread, messages: UIMessage[]) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<FileUIPart[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"command" | "save" | null>(null);
  const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
  const pending = outgoing && !received(outgoing, thread, messages) ? outgoing : null;
  if (outgoing && !pending) setOutgoing(null);
  const shown = useMemo(() => preview(thread, messages, pending), [thread, messages, pending]);

  const sending = async (send: () => Promise<void>, kind: "command" | "save" = "command") => {
    setBusy(kind);
    setError(null);
    try {
      await send();
    } catch (err) {
      setError(errorMessage(err));
      throw err;
    } finally {
      setBusy(null);
    }
  };
  const submit = (typed: string, kind: Outgoing["kind"], save: (id: string, sent: string) => Promise<void>) =>
    sending(async () => {
      const id = crypto.randomUUID();
      const createdAt = Date.now();
      const next: Outgoing = kind === "steer"
        ? { kind, message: { id, text: typed, files, createdAt } }
        : { kind, message: userMessage({ id, typed, files, createdAt }, thread.messages, thread.mode) };
      setOutgoing(next);
      setText("");
      setFiles([]);
      try {
        // A steer is numbered only when taken in. A spec item is numbered by the main process as it is saved.
        await save(id, kind === "chat" ? next.message.text : typed);
      } catch (err) {
        setOutgoing(null);
        const original = text || typed;
        setText((current) => (current ? original + "\n" + current : original));
        setFiles((current) => [...files, ...current]);
        throw err;
      }
    }, "save");

  const remove = (file: FileUIPart) => setFiles((current) => current.filter((f) => f !== file));
  const attach = (added: FileUIPart[]) => setFiles((current) => [...current, ...added]);
  const composer = { text, onTextChange: setText, busy: busy === "command", saving: busy === "save", error, onClearError: () => setError(null), files, onRemoveFile: remove, onAttach: attach, onError: setError };
  const savingSteer = pending?.kind === "steer" ? pending.message.id : null;
  const sendingMessage = pending?.kind === "chat" || pending?.kind === "spec";
  return { composer, busy: busy !== null, files, setText, setFiles, sending, submit, shown, savingSteer, sendingMessage };
}
