import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { arrayMove, SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { FileUIPart, UIMessage } from "ai";
import clsx from "clsx";
import { X } from "lucide-react";
import { useMemo, type Dispatch, type ReactElement, type ReactNode, type SetStateAction } from "react";
import { orderedSteers } from "../shared/newChat";
import { savedLog } from "../shared/specState";
import type { AppState, Message, Steer, Thread } from "../shared/types";
import { api } from "./api";
import { IncomingMessage } from "./ChatMessage";
import { FileCards } from "./FileCards";
import { UserBubble } from "./UserBubble";
import { updateState } from "./queries";
import { DRAG, dropClick } from "./sortableTabs";
import { showError } from "./ui/ErrorPopups";

// Interruptions look like sent messages immediately. Keep the take-back and reorder actions available
// until the provider picks them up, without a second queue presentation.
const ALONG = [restrictToVerticalAxis, restrictToParentElement];

/** IDs of what the chat here shows: its messages, and those its replies took in (their steering messages). */
export function shownIds(messages: UIMessage[]): Set<string> {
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
export function withSent(messages: UIMessage[], saved: Message[], going: boolean): UIMessage[] {
  const shown = shownIds(messages);
  // While the turn is live, this also covers a save that beat startup or raced the turn ending.
  // Only bridge the saved tail. An Undo must not pull older messages into an unrelated stream.
  let from = saved.length;
  while (from > 0 && saved[from - 1]?.role === "user" && (going || saved[from - 1]?.steered)) from--;
  const sent = saved.slice(from).filter((m) => !shown.has(m.id) && !m.app);
  return sent.length > 0 ? [...messages, ...savedLog(sent)] : messages;
}

/** Keep the plan and requests above interruptions across the save and provider acknowledgement.
 * The thinking cube follows even the messages still waiting for delivery. */
export function withActivity(rows: ReactElement[], log: { shown: UIMessage[]; messages: UIMessage[]; saved: Message[] }, activity: ReactElement) {
  const { shown, messages, saved } = log;
  let at = shown.length;
  if (shown.at(-1)?.role === "user") {
    const ids = new Set<string>();
    for (let i = saved.length - 1; i >= 0; i--) {
      const m = saved[i];
      if (!m?.steered) break;
      if (!m.app) ids.add(m.id);
    }
    const last = messages.at(-1);
    if (last?.role === "assistant") {
      for (const part of last.parts) if (part.type === "steering-message") ids.add(part.id);
    }
    while (at > 0 && ids.has(shown[at - 1]?.id ?? "")) at--;
  }
  rows.splice(at, 0, activity);
  return rows;
}

/** The input box's words and files, which a steer taken back goes atop. */
interface Box {
  setText: Dispatch<SetStateAction<string>>;
  setFiles: Dispatch<SetStateAction<FileUIPart[]>>;
}

/** The chat's steers waiting, at its end: each × puts it back atop what's in the input box (`box`); each drags to another place. */
export function useSteers(thread: Thread, messages: UIMessage[], box: Box, saving: ReadonlySet<string>): ReactNode {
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
  // Its steers are with its messages, which the page holds while it's shown (chatMessages.ts).
  const ordered = (ids: string[]) => (s: AppState): AppState => {
    const held = s.messages?.[thread.id];
    return held?.steers ? { ...s, messages: { ...s.messages, [thread.id]: { ...held, steers: orderedSteers(held.steers, ids) } } } : s;
  };
  const move = (ids: string[]) => void updateState(() => api.moveSteers(thread.id, ids), ordered(ids)).catch((err: unknown) => showError("Couldn’t move the message", err));
  return <Steers steers={steers} saving={saving} onTakeBack={(steer) => void takeBack(steer).catch((err: unknown) => showError("Couldn’t take the message back", err))} onMove={move} />;
}

interface SteersProps {
  steers: Steer[];
  /** A steer shown before it is saved cannot be moved or taken back yet. */
  saving: ReadonlySet<string>;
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
        <div className="steers">
          {steers.map((steer) => (
            <SteerRow key={steer.id} steer={steer} saving={saving.has(steer.id)} onTakeBack={() => onTakeBack(steer)} />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}

/** Copy and Remove occupy the same space as Copy and Edit on a delivered message. */
function SteerRow({ steer, saving, onTakeBack }: { steer: Steer; saving: boolean; onTakeBack: () => void }) {
  const { setNodeRef, transform, listeners, isDragging } = useSortable({ id: steer.id, disabled: saving, transition: null });
  const remove = !steer.inboxId && (
    <button type="button" className="icon-button small message-edit" aria-label="Remove" disabled={saving} onClick={onTakeBack}>
      <X size={14} />
    </button>
  );
  const message = steer.text ? (
    <UserBubble title={null} text={steer.text} files={steer.files} sender={steer.inboxId ? steer.sender?.name : undefined} before={remove} />
  ) : (
    <div className="message-row"><FileCards className="message-files" files={steer.files ?? []} />{remove}</div>
  );
  return (
    <div ref={setNodeRef} className={clsx("user-message steer", isDragging && "moving")} style={{ transform: CSS.Translate.toString(transform) }} {...listeners}>
      {steer.viaChat ? <IncomingMessage viaChat={steer.viaChat} sender={steer.sender?.name} text={steer.text} /> : message}
    </div>
  );
}
