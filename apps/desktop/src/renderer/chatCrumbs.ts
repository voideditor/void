import type { RemoteTask } from "../shared/teams";
import type { AppState } from "../shared/types";
import { tabNameOf, taskRootOf } from "./shell";
import { sideChatsOf } from "./sideTabs";

/** A chat, and the chat whose page shows it: a side chat's, the chat it's beside; any other's, its own. */
function pageOf(state: AppState, chatId: string) {
  const chat = state.threads.find((t) => t.id === chatId);
  const beside = chat?.sideOf ? state.threads.find((t) => t.id === chat.sideOf) : undefined;
  return { chat, page: beside ?? chat };
}

/** The task a chat's in (its own chat's id); null for a chat this computer doesn't have. A link to one in another is away (Link). */
export function taskOf(state: AppState, chatId: string): string | null {
  const { page } = pageOf(state, chatId);
  return page ? taskRootOf(state, page).id : null;
}

/**
 * Where a chat is, whole, as a link to it from another task says on hover (docs/design.md, Link): its project › its task
 * (the title bar's crumbs) › one of the task's agents by its tab (Agent 1, 2…); a side chat, the chat it's beside's › its
 * own tab (Side Chat 1…). Null for a chat this computer doesn't have.
 */
export function crumbsOf(state: AppState, chatId: string): string[] | null {
  const { chat, page } = pageOf(state, chatId);
  if (!chat || !page) return null;
  const root = taskRootOf(state, page);
  const project = state.projects.find((p) => p.id === page.projectId)?.name;
  const crumbs = project ? [project, root.title] : [root.title];
  if (root.id !== page.id) crumbs.push(tabNameOf(state, page.id) ?? page.title);
  if (page === chat) return crumbs;
  const side = sideChatsOf(state.threads, page.id).indexOf(chat.id);
  return [...crumbs, side < 0 ? chat.title : `Side Chat ${side + 1}`];
}

/** Where a teammate's chat is, whole: its task's project (here, else its repository), its task, then its own name if it isn't the task's own chat. */
export function remoteCrumbs(state: AppState, task: RemoteTask, title: string): string[] {
  const project = state.projects.find((p) => p.id === task.projectId)?.name ?? task.repo;
  return title === task.title ? [project, task.title] : [project, task.title, title];
}
