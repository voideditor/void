import { useSyncExternalStore } from "react";
import { revealRow } from "./moved";

/**
 * A chat the sidebar's to show, whose row there is the one sign of it (made by ⌘↩ on a project's page, which has no rows:
 * boxTasks.ts): its project's list gone on as far as the session it's in (SidebarSessions.tsx), and its row flashing once it's
 * drawn, as a moved row does (docs/design.md, Moved rows).
 */
let shown: string | null = null;
const listeners = new Set<() => void>();

export function showInSidebar(id: string): void {
  shown = id;
  for (const changed of listeners) changed();
  revealRow(`.project-tasks .row[data-key="${CSS.escape(id)}"]`);
}

export const useShownInSidebar = (): string | null =>
  useSyncExternalStore(
    (changed) => {
      listeners.add(changed);
      return () => void listeners.delete(changed);
    },
    () => shown,
  );
