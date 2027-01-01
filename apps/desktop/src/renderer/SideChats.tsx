import { Suspense, useMemo } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import type { AppState, Thread, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { OpenAttachment } from "./attachmentFiles";
import { restoreOf } from "./boardStatus";
import { useKept } from "./kept";
import { latestTurn } from "./changesScope";
import { chatIn } from "./chatMessages";
import { KeptChats, ReadingChat, type useKeptChats } from "./KeptChats";
import { sideChatBeingMade, startMaking } from "./making";
import { WORDS } from "./MessageField";
import { answer, changeSettings, chatOriginQuery, goingOn, putState, queryClient, updateState } from "./queries";
import type { Shell } from "./shell";
import type { ShellActions, SideActions } from "./shellActions";
import { lightSide } from "./moved";
import { chatTab, chooseChat, isKept, openRunning, openTurn, shownTabs, tabsOf, unchooseChat } from "./sideTabs";
import { chatRepo } from "./target";
import { ThreadView } from "./ThreadView";
import { report } from "./ui/ErrorPopups";

// Side chats (docs/design.md, A side chat): chats in the column beside a chat, its tabs; the column's width, its tab's own;
// and its other tabs kept as they were left (As it was left).

const KeptTabViews = lazyWithPreload(() => import("./Panes").then((m) => ({ default: m.KeptTabViews })));
requestIdleCallback(() => void KeptTabViews.preload());

/** How many of the tabs beside chats stay drawn once shown (Changes, Files, PR, CI, Running: isKept), all columns' together. */
const KEPT_TABS = 8;

/** A tab kept drawn: its column's key (its chat's) and its own. */
export const keptTabId = (column: string, tab: string) => `${column}\n${tab}`;


/**
 * What the column shown has for its tabs: its folder (its chat's), its project, its chat, whose Background tab it has, that
 * chat's latest turn that changed files (Changes' This turn), and its task's reviews if it's the task's own chat's.
 */
export function columnOf(shell: Shell, actions: SideActions) {
  const owner = shell.thread?.id ?? null;
  const turn = owner === null ? undefined : latestTurn(chatIn(shell.state, owner)?.messages);
  return { column: shell.sideKey, cwd: shell.cwd, projectId: shell.at?.projectId ?? null, actions, owner, turn, runs: shell.taskRoot?.id === owner ? shell.reviewRuns : null };
}
export type Column = ReturnType<typeof columnOf>;

/**
 * The tabs beside chats shown last, each kept drawn as it was left while it's in its column (isKept): those in front of the
 * column shown (one in each half, split), the chat's page showing it, first.
 */
export function useKeptTabs({ view, sideShown, sideKey, panes, sides }: Shell) {
  const page = (view.kind === "thread" || view.kind === "agent") && sideShown;
  const shown = page ? shownTabs(panes).flatMap((t) => (isKept(t) ? [keptTabId(sideKey, t.key)] : [])) : [];
  /** A kept tab, as its column has it now (in either half). */
  const tabOf = (id: string) => {
    const at = id.indexOf("\n");
    const column = id.slice(0, at);
    const its = column === sideKey ? panes : sides[column]?.panes;
    return its && tabsOf(its).find((t) => t.key === id.slice(at + 1));
  };
  const exists = (id: string) => {
    const tab = tabOf(id);
    return !!tab && isKept(tab);
  };
  return { ...useKept(shown, exists, KEPT_TABS), shown, tabOf };
}
export type KeptTabs = ReturnType<typeof useKeptTabs>;

/** The tabs kept drawn (useKeptTabs), each into its box; the one in front put in its column (SidePanel). */
export function KeptSideTabs({ shell, actions, sideActions, kept }: { shell: Shell; actions: ShellActions; sideActions: SideActions; kept: KeptTabs }) {
  return (
    kept.kept.length > 0 && (
      <OpenAttachment.Provider value={actions.openAttachment}>
        <Suspense fallback={null}>
          <KeptTabViews kept={kept} at={columnOf(shell, sideActions)} />
        </Suspense>
      </OpenAttachment.Provider>
    )
  );
}

/** The column's width till it's dragged, a percent of the chat's row. */
export const SIDE_WIDTH = 45;

/** The side chats in front in the column shown: its top half's, then its bottom half's (split), each if one is. */
export function shownSideChats({ sideShown, panes }: Shell): string[] {
  return sideShown ? shownTabs(panes).flatMap((t) => (t.kind === "chat" ? [t.id] : [])) : [];
}

/** The side chat in front: its input box ready to type in, once it's drawn. */
export const focusSideChat = () => requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-pane="side"] ${WORDS}`)?.focus());

/**
 * New side chat, in place of the new tab `key`: beside the chat shown, in its worktree, there at once as it'll be saved
 * (making.ts), its input box ready to type in; if it can't be made, the new tab again. `behind`, in a tab after it, the new tab still in front.
 */
export function newSideChat(s: Shell, key: string, behind = false) {
  const beside = s.thread;
  if (!beside || beside.worktreePath === null || beside.making) return;
  const chat = sideChatBeingMade(s.state, beside, crypto.randomUUID(), { origin: queryClient.getQueryData(chatOriginQuery.queryKey), ai: s.aiSettings });
  const done = startMaking(chat);
  s.updatePanes((p) => chooseChat(p, key, chat.id, behind), beside.id);
  if (behind) lightSide(beside.id, chatTab(chat.id).key);
  else focusSideChat();
  api.createSideChat(beside.id, chat.id).then(
    ({ state: next }) => {
      putState(next);
      done(true);
    },
    (err: unknown) => {
      s.updatePanes((p) => unchooseChat(p, chat.id, behind), beside.id);
      done(false);
      report(err);
    },
  );
}

const noRequests: UserRequest[] = [];
const noWork: WorkItem[] = [];

/**
 * The side chats shown last, each drawn into its box and kept as it was there (what's typed, where it's scrolled: KeptChats);
 * the one in front is put in its column (ChatPlace, in SidePanel). Each a chat as any, in chat mode.
 */
export function KeptSideChats({ shell, actions, kept }: { shell: Shell; actions: ShellActions; kept: ReturnType<typeof useKeptChats> }) {
  return (
    <OpenAttachment.Provider value={actions.openAttachment}>
      <KeptChats {...kept}>
        {(id) => {
          const chat = chatIn(shell.state, id);
          return chat ? <SideChat chat={chat} state={shell.state} actions={actions} /> : <ReadingChat />;
        }}
      </KeptChats>
    </OpenAttachment.Provider>
  );
}

function SideChat({ chat, state, actions }: { chat: Thread; state: AppState; actions: ShellActions }) {
  // The same array while they're the same: its messages don't draw again for each change elsewhere.
  const requests = useMemo(() => {
    const mine = state.requests.filter((r) => r.threadId === chat.id);
    return mine.length > 0 ? mine : noRequests;
  }, [state.requests, chat.id]);
  return (
    <ThreadView
      thread={chat}
      requests={requests}
      work={state.work[chat.id] ?? noWork}
      onOpenWork={(id) => actions.openBesideChat(chat.id, (p) => openRunning(p, { kind: "work", chat: chat.id, id }))}
      onOpenRunning={() => actions.openBesideChat(chat.id, (p) => openRunning(p, null))}
      going={state.replying.includes(chat.id)} stopping={state.stopping.includes(chat.id)} steering={state.steering.includes(chat.id)}
      onAnswer={answer}
      onRun={actions.runCommand}
      onOpenFile={actions.openFile}
      onOpenEdits={(to, file) => actions.openBesideChat(chat.id, (p) => openTurn(p, to, file))}
      onSend={(text, files, id) => updateState(() => api.sendMessage(chat.id, text, files, { id }))}
      onSteer={(text, files, id, { sending, ...how } = {}) => updateState(() => api.sendSteer(chat.id, text, files, { id, ...how }), sending && goingOn(chat.id))}
      onSettingsChange={(change) => changeSettings(chat.id, change)}
      onOpenSettings={actions.openApiKeys}
      restore={restoreOf(state, chat)}
      repo={chatRepo(state.projects, chat)}
      autoFocus={false}
    />
  );
}
