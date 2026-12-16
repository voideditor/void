import { useLayoutEffect, useMemo, type RefObject } from "react";
import type { GroupImperativeHandle } from "react-resizable-panels";
import type { AppState, Thread, UserRequest, WorkItem } from "../shared/types";
import { api } from "./api";
import { OpenAttachment } from "./attachmentFiles";
import { KeptChats, type useKeptChats } from "./KeptChats";
import { sideChatBeingMade, startMaking } from "./making";
import { answer, chatOriginQuery, editThread, queryClient, stateKey, updateState } from "./queries";
import type { Shell } from "./shell";
import type { ShellActions } from "./shellActions";
import { chooseChat, openRunning, shownTabs, unchooseChat } from "./sideTabs";
import { ThreadView } from "./ThreadView";
import { report } from "./ui/ErrorPopups";

// Side chats (docs/design.md, A side chat): chats in the column beside a chat, its tabs; and the column's width, its tab's own.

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
