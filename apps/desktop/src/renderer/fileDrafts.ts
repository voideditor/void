import { useSyncExternalStore } from "react";
import type { Confirmation } from "./ConfirmDialog";

/** Unsaved edits in the Files tab, by file: kept while another file or tab is in front, until saved or discarded. */
let drafts: ReadonlyMap<string, string> = new Map();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** A file's unsaved text; null when it has none (saved, discarded, or back as it was). */
export function setDraft(file: string, text: string | null): void {
  if ((drafts.get(file) ?? null) === text) return;
  const next = new Map(drafts);
  if (text === null) next.delete(file);
  else next.set(file, text);
  drafts = next;
  for (const listener of listeners) listener();
}

export const draftOf = (file: string): string | null => drafts.get(file) ?? null;
export const useDrafts = (): ReadonlyMap<string, string> => useSyncExternalStore(subscribe, () => drafts);

/** Closes a file's tab (its ×, or ⌘W while it's in front); with unsaved edits, once the user agrees to lose them. */
export async function closeFileTab(file: string, confirm: (question: Confirmation) => Promise<boolean>, onClose: (file: string) => void): Promise<void> {
  if (draftOf(file) !== null) {
    if (!(await confirm({ title: `Close ${file.split("/").pop()}?`, description: "This will discard the current changes.", action: "Discard edits", danger: true }))) return;
    setDraft(file, null);
  }
  onClose(file);
}
