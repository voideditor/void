import { CornerDownRight, MessageSquare, Sparkles, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { byTabOrder } from "../../shared/newChat";
import { lookup } from "../../shared/sessions";
import { isAside, type AppState, type ClosedBackgroundAgent, type ThreadInfo } from "../../shared/types";
import { readDeletion } from "../queries";
import { Tip } from "../Tip";
import { CrumbSeparator } from "../ui/CrumbSeparator";
import { NameIn } from "../ui/NameIn";

export interface ArchiveActions {
  unarchive: (id: string) => void;
  remove: (id: string) => void;
  removeAll: (ids: string[]) => void;
  deleteSession: (id: string) => void;
  deleteSessions: (ids: string[]) => void;
}

type Chat = ThreadInfo | ClosedBackgroundAgent;
type Row = { chat: Chat; nested?: boolean; note?: string; kind?: { icon: LucideIcon; label: string } };
const sideChat = { icon: MessageSquare, label: "Side chat" };
const backgroundAgent = { icon: Sparkles, label: "Background agent" };
const newest = (a: Chat, b: Chat) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0);

/** The archived sessions, newest first. Agents go under the chat they report to (the one that started them, or the one
 * they moved under), in tab order. An agent archived on its own still names its parent, and has its own Restore and Delete. */
function sessionRows(threads: ThreadInfo[], byId: (id: string) => ThreadInfo | undefined): Row[] {
  const children = new Map<string, ThreadInfo[]>();
  const roots: ThreadInfo[] = [];
  const parentOf = (t: ThreadInfo) => {
    const parent = t.parentId && byId(t.parentId);
    return parent && !isAside(parent) ? parent : undefined;
  };
  for (const t of threads) {
    if (!t.archivedAt || isAside(t)) continue;
    const parent = parentOf(t);
    if (!parent?.archivedAt) roots.push(t);
    else {
      const tabs = children.get(parent.id) ?? [];
      tabs.push(t);
      children.set(parent.id, tabs);
    }
  }
  const rows: Row[] = [];
  function add(chat: ThreadInfo, root: ThreadInfo) {
    const parent = parentOf(chat);
    const nested = chat !== root;
    const earlier = (chat.archivedAt ?? 0) < (root.archivedAt ?? 0);
    const under = parent && parent !== root && parent.title;
    const note = [chat.selfArchived && "Archived itself", earlier && "Archived earlier", under && `Under ${under}`].filter(Boolean).join(" · ");
    rows.push({ chat, nested, note });
    for (const tab of children.get(chat.id)?.sort(byTabOrder) ?? []) add(tab, root);
  }
  for (const root of roots.sort(newest)) add(root, root);
  return rows;
}

/** What a list's Delete and Delete all do; `read`, what a Delete asks read as it's reached (a session's: readDeletion). */
type Ways = { remove: ArchiveActions["remove"]; removeAll: ArchiveActions["removeAll"]; read?: (id: string) => void };

/** Archived sidebar items lists only independently closed side chats and background agents. A session's chats are restored or
 * deleted together by ID, never by folder: two sessions can share one, or one session can have several (or none). */
export function archiveLists(state: AppState, actions: ArchiveActions) {
  const byId = lookup(state.threads);
  const sides = state.threads.filter((t) => t.archivedAt && t.role === "side" && !(t.sideOf && byId(t.sideOf)?.archivedAt));
  const closed = [
    ...sides.map((chat) => ({ chat, kind: sideChat })),
    ...state.closedBackgroundAgents.map((chat) => ({ chat, kind: backgroundAgent })),
  ].sort((a, b) => newest(a.chat, b.chat));
  const list = (rows: Row[], empty: string, { remove, removeAll, read }: Ways) => {
    const ids = rows.filter((row) => !row.nested).map(({ chat }) => chat.id);
    return {
      content: <ArchivedList rows={rows} projects={state.projects} empty={empty} restore={actions.unarchive} remove={remove} read={read} />,
      action: ids.length > 0 && <button type="button" className="button" onClick={() => removeAll(ids)}>Delete all</button>,
    };
  };
  return {
    chats: list(closed, "No archived sidebar items", { remove: actions.remove, removeAll: actions.removeAll }),
    // A session's Delete: what it asks read as it's reached, so the question shows in the click's own frame.
    sessions: list(sessionRows(state.threads, byId), "No archived sessions", { remove: actions.deleteSession, removeAll: actions.deleteSessions, read: (id) => void readDeletion(id).catch(() => {}) }),
  };
}

type ListProps = { rows: Row[]; projects: AppState["projects"]; empty: string; restore: (id: string) => void; remove: (id: string) => void; read?: ((id: string) => void) | undefined };

function ArchivedList({ rows, projects, empty, restore, remove, read }: ListProps) {
  const apart = new Set(rows.map(({ chat }) => chat.projectId)).size > 1;
  return (
    <ul className="archived">
      {rows.length === 0 && <li className="empty"><span className="label">{empty}</span></li>}
      {rows.map(({ chat, nested, note, kind }) => {
        const { id, title, projectId, worktreeLabel } = chat;
        const project = apart ? projects.find((p) => p.id === projectId)?.name : null;
        const location = [project, worktreeLabel].filter(Boolean).join(" › ");
        const where = [note, location].filter(Boolean).join(" · ");
        return (
          <li key={id} data-nested={nested || undefined}>
            {nested && <CornerDownRight size={14} aria-label="Nested session" role="img" />}
            <NameIn id={id} className="label" text={title} />
            {kind && (
              <Tip label={kind.label}>
                <kind.icon size={14} role="img" aria-label={kind.label} tabIndex={0} />
              </Tip>
            )}
            {where && (
              <Tip label={where} cut>
                <span className="where">{note}{note && location && " · "}{project}{project && worktreeLabel && <CrumbSeparator />}{worktreeLabel}</span>
              </Tip>
            )}
            {!nested && <>
              <Tip label="Restore">
                <button type="button" className="icon-button small setting-action" aria-label={`Restore ${title}`} onClick={() => restore(id)}><Undo2 size={14} /></button>
              </Tip>
              <Tip label="Delete">
                <button type="button" className="icon-button small setting-action" aria-label={`Delete ${title}`} onPointerEnter={() => read?.(id)} onFocus={() => read?.(id)} onClick={() => remove(id)}><Trash2 size={14} /></button>
              </Tip>
            </>}
          </li>
        );
      })}
    </ul>
  );
}
