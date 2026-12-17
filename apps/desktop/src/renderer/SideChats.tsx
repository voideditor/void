import { Suspense, useLayoutEffect, useMemo, type RefObject } from "react";
import { lazyWithPreload } from "react-lazy-with-preload";
import type { GroupImperativeHandle } from "react-resizable-panels";
import { agentsAtWork } from "../shared/kanban";
import type { AppState, ReviewRun, Thread, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { OpenAttachment } from "./attachmentFiles";
import { useKept } from "./kept";
import { KeptChats, type useKeptChats } from "./KeptChats";
import { sideChatBeingMade, startMaking } from "./making";
import { answer, chatOriginQuery, editThread, queryClient, stateKey, updateState } from "./queries";
import type { Shell } from "./shell";
import type { ShellActions, SideActions } from "./shellActions";
import { chooseChat, isKept, openRunning, shownTabs, tabsOf, unchooseChat } from "./sideTabs";
import { ThreadView } from "./ThreadView";
import { report } from "./ui/ErrorPopups";

// Side chats (docs/design.md, A side chat): chats in the column beside a chat, its tabs; the column's width, its tab's own;
// and its other tabs kept as they were left (As it was left).

const KeptTabViews = lazyWithPreload(() => import("./Panes").then((m) => ({ default: m.KeptTabViews })));
requestIdleCallback(() => void KeptTabViews.preload());

/** How many of the tabs beside chats stay drawn once shown (Changes, Files, PR, CI, Background: isKept), all columns' together. */
const KEPT_TABS = 8;

/** A tab kept drawn: its column's key (its chat's) and its own. */
export const keptTabId = (column: string, tab: string) => `${column}\n${tab}`;

const noRuns: ReviewRun[] = [];

/**
 * What the column shown has for its tabs: its folder (its chat's), its project, its chat, whose Background tab it has, and its
 * task's reviews if it's the task's own chat's.
 */
export function columnOf(shell: Shell, actions: SideActions) {
  const owner = shell.thread?.id ?? null;
  return { column: shell.sideKey, cwd: shell.cwd, projectId: shell.at?.projectId ?? null, actions, owner, runs: shell.taskRoot?.id === owner ? shell.reviewRuns : noRuns };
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
export const focusSideChat = () => requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[data-pane="side"] .thread-composer textarea')?.focus());

/**
 * New side chat, in place of the new tab `key`: beside the chat shown, in its worktree, there at once as it'll be saved
 * (making.ts), its input box ready to type in; if it can't be made, the new tab again.
 */
export function newSideChat(s: Shell, key: string) {
  const beside = s.thread;
  if (!beside || beside.worktreePath === null || beside.making) return;
  const chat = sideChatBeingMade(s.state, beside, crypto.randomUUID(), queryClient.getQueryData(chatOriginQuery.queryKey));
  const done = startMaking(chat);
  s.updatePanes((p) => chooseChat(p, key, chat.id), beside.id);
  focusSideChat();
  api.createSideChat(beside.id, chat.id).then(
    ({ state: next }) => {
      queryClient.setQueryData(stateKey, next);
      done(true);
    },
    (err: unknown) => {
      s.updatePanes((p) => unchooseChat(p, chat.id), beside.id);
      done(false);
      report(err);
    },
  );
}

/**
 * The column's width, its tab's own: as another tab shows, its column's (as it was dragged there; else at first), before the
 * frame; dragged, it's kept for that tab.
 */
export function useSideWidth(group: RefObject<GroupImperativeHandle | null>, { sideKey, sideShown, sideSize }: Shell) {
  useLayoutEffect(() => {
    const handle = group.current;
    if (!handle || !sideShown) return;
    const size = sideSize ?? SIDE_WIDTH;
    const now = handle.getLayout().side;
    if (now !== undefined && Math.abs(now - size) > 0.1) handle.setLayout({ chat: 100 - size, side: size });
  }, [group, sideKey, sideShown, sideSize]);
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
      <KeptChats boxes={kept.boxes} kept={kept.kept}>
        {(id) => {
          const chat = shell.state.threads.find((t) => t.id === id);
          return chat && <SideChat chat={chat} state={shell.state} onBack={shell.goBack} actions={actions} />;
        }}
      </KeptChats>
    </OpenAttachment.Provider>
  );
}

function SideChat({ chat, state, onBack, actions }: { chat: Thread; state: AppState; onBack: () => void; actions: ShellActions }) {
  // The same array while they're the same: its messages don't draw again for each change elsewhere.
  const requests = useMemo(() => {
    const mine = state.requests.filter((r) => r.threadId === chat.id);
    return mine.length > 0 ? mine : noRequests;
  }, [state.requests, chat.id]);
  return (
    <ThreadView
      thread={chat}
      mode={chat.mode ?? "legacy"}
      requests={requests}
      work={state.work[chat.id] ?? noWork}
      onOpenWork={(id) => actions.openBesideChat(chat.id, (p) => openRunning(p, { kind: "work", chat: chat.id, id }))}
      onOpenRunning={() => actions.openBesideChat(chat.id, (p) => openRunning(p, null))}
      since={state.replyingSince[chat.id]}
      going={state.replying.includes(chat.id)}
      agentsAtWork={agentsAtWork(chat.id, state)}
      onAnswer={answer}
      onRun={actions.runCommand}
      onOpenFile={actions.openFile}
      onSend={(text, files) => updateState(() => api.sendMessage(chat.id, text, files))}
      onSendSpec={(text, files) => updateState(() => api.sendSpec(chat.id, text, files))}
      onModelChange={(model) => editThread(chat.id, () => api.setThreadModel(chat.id, model), (t) => ({ ...t, model }))}
      onOpenSettings={actions.openApiKeys}
      onBack={onBack}
      suggestion={null}
      autoFocus={false}
    />
  );
}
