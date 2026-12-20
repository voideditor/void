import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { FileUIPart, UIMessage } from "ai";
import clsx from "clsx";
import { X } from "lucide-react";
import { useMemo, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { orderedSteers } from "../shared/newChat";
import { savedLog } from "../shared/specState";
import type { Message, Steer, Thread } from "../shared/types";
import { api } from "./api";
import { FileCards } from "./FileCards";
import { MessageText } from "./MessageText";
import { updateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

/**
 * Steering a reply (docs/design.md, Steering a reply): what the user sent while the reply went, not taken in yet, dimmed at the
 * chat's end, each with its × (taken back to the input box) and dragged to another place. Taken in, it's their message where
 * the reply took it; sent as the reply ended, after it.
 */

const ALONG = [restrictToVerticalAxis, restrictToParentElement];

/** IDs of what the chat here shows: its messages, and those its replies took in (their steering messages). */
function shownIds(messages: UIMessage[]): Set<string> {
  return new Set(messages.flatMap((m) => [m.id, ...m.parts.flatMap((part) => (part.type === "steering-message" ? [part.id] : []))]));
}

/** Agent reports share the delivery queue. Only a person's messages can be moved or taken back here. */
export function waiting(steers: Steer[] | undefined, messages: UIMessage[]): Steer[] {
  if (!steers) return [];
  const shown = shownIds(messages);
  return steers.filter((s) => !s.app && !shown.has(s.id));
}

/**
 * The chat here, then the steers saved as messages that it hasn't heard of yet (taken in before the reply says where, or sent as
 * it ended), where they'll be: at its end, so one goes from waiting to sent where it was, never a frame of it nowhere.
 */
export function withSent(messages: UIMessage[], saved: Message[]): UIMessage[] {
  const shown = shownIds(messages);
  // Only those last in the chat as saved: none from a chat brought back (Undo edit) before it's shown so.
  let from = saved.length;
  while (from > 0 && saved[from - 1]?.role === "user" && saved[from - 1]?.steered) from--;
  const sent = saved.slice(from).filter((m) => !shown.has(m.id));
  return sent.length > 0 ? [...messages, ...savedLog(sent)] : messages;
}

/** The input box's words and files, which a steer taken back goes atop. */
interface Box {
  setText: Dispatch<SetStateAction<string>>;
  setFiles: Dispatch<SetStateAction<FileUIPart[]>>;
}

/** The chat's steers waiting, at its end: each × puts it back atop what's in the input box (`box`); each drags to another place. */
export function useSteers(thread: Thread, messages: UIMessage[], box: Box, saving: string | null): ReactNode {
  const steers = useMemo(() => waiting(thread.steers, messages), [thread.steers, messages]);
  const takeBack = async (steer: Steer) => {
    const back = await api.unsteer(thread.id, steer.id);
    await updateState(() => Promise.resolve(back.state));
    // Taken in meanwhile, it's sent: nothing to put back.
    const { steer: taken } = back;
    if (!taken) return;
    box.setText((typed) => (typed ? `${taken.text}\n${typed}` : taken.text));
    box.setFiles((files) => [...(taken.files ?? []), ...files]);
  };
  const ordered = (ids: string[]) => (t: Thread): Thread => (t.id === thread.id && t.steers ? { ...t, steers: orderedSteers(t.steers, ids) } : t);
  const move = (ids: string[]) =>
    void updateState(() => api.moveSteers(thread.id, ids), (s) => ({ ...s, threads: s.threads.map(ordered(ids)) })).catch((err: unknown) => showError("Couldn’t move the message", err));
  return <Steers steers={steers} saving={saving} onTakeBack={(steer) => void takeBack(steer).catch((err: unknown) => showError("Couldn’t take the message back", err))} onMove={move} />;
}

interface SteersProps {
  steers: Steer[];
  /** A steer shown before it is saved cannot be moved or taken back yet. */
  saving: string | null;
  /** Its ×: taken back, to the input box. */
  onTakeBack: (steer: Steer) => void;
  /** Dragged to another place: the steers' IDs in their new order. */
  onMove: (ids: string[]) => void;
}

/** The steers waiting, in order, at the chat's end. */
function Steers({ steers, saving, onTakeBack, onMove }: SteersProps) {
  const sensors = useSensors(useSensor(PointerSensor, DRAG));
  const ids = steers.map((s) => s.id);
  if (steers.length === 0) return null;
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={ALONG}
      // Its words for screen readers in the page's body, not among the chat's messages (which an edit dims, docs/design.md).
      accessibility={{ container: document.body }}
      onDragEnd={({ active, over }) => {
        dropClick();
        if (over && active.id !== over.id) onMove(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))));
      }}
      onDragCancel={dropClick}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <div className="steers steer-queue" role="group" aria-label="Queued messages">
          {steers.map((steer) => (
            <SteerRow key={steer.id} steer={steer} saving={steer.id === saving} onTakeBack={() => onTakeBack(steer)} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

/** A steer as the message it'll be, dimmed, its × under it where a sent one's pencil is; dragged by itself. */
function SteerRow({ steer, saving, onTakeBack }: { steer: Steer; saving: boolean; onTakeBack: () => void }) {
  const { setNodeRef, transform, transition, listeners, isDragging } = useSortable({ id: steer.id, disabled: saving });
  return (
    <div ref={setNodeRef} className={clsx("steer", isDragging && "moving")} style={{ transform: CSS.Translate.toString(transform), transition }} {...listeners}>
      {steer.files && !steer.text && <FileCards className="message-files" files={steer.files} />}
      <div className="message-row">
        {!steer.inboxId && <button type="button" className="icon-button small steer-remove" aria-label="Remove" disabled={saving} onClick={onTakeBack}>
          <X size={14} />
        </button>}
        {steer.text && <MessageText title={null} text={steer.text} files={steer.files} sender={steer.inboxId ? steer.sender?.name : undefined} />}
      </div>
    </div>
  );
}
