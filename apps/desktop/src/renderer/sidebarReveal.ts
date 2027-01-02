import { useSyncExternalStore } from "react";
import { flash, whenDrawn } from "./moved";

/**
 * A chat the sidebar's to show, whose row there is the one sign of it (made by ⌘↩ on a project's page, which has no rows:
 * boxTasks.ts): its project's list gone on as far as the session it's in (SidebarSessions.tsx), and its row ringed once it's
 * drawn, as a row gone to is (docs/design.md, Rows gone to), a newer one's putting out the one before. Asked once: done as that
 * row's ringed, or once it's been looked for a while (moved.ts's WATCH, and its ring's start), the list then as it was left, as
 * far as it went.
 */
let shown: string | null = null;
let ringing: Animation | null = null;
const listeners = new Set<() => void>();

function tell(id: string | null): void {
  shown = id;
  for (const changed of listeners) changed();
}

export function showInSidebar(id: string): void {
  tell(id);
  const done = () => {
    if (shown === id) tell(null);
  };
  whenDrawn(`.project-tasks .row[data-key="${CSS.escape(id)}"]`, (row) => {
    ringing?.cancel();
    ringing = flash(row);
    done();
  });
  window.setTimeout(done, 3000);
}

export const useShownInSidebar = (): string | null =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
    () => shown,
  );
