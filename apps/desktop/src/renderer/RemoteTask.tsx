import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, type ReactNode } from "react";
import { savedLog } from "../shared/specState";
import type { OutgoingMessage, RemoteChat, RemoteTask, Thread } from "../shared/types";
import { api, errorMessage, on } from "./api";
import { IncomingMessage } from "./ChatMessage";
import { agentTabValue, MainTabs, useSpecTranscripts } from "./ChatTabs";
import { useChatScroll } from "./chatScroll";
import { Composer } from "./Composer";
import { DeclinedMessage } from "./DeclinedMessage";
import { Find } from "./find/FindBar";
import { ChatPlace, KeptChats, useKeptChats } from "./KeptChats";
import { openProject } from "./openProjects";
import { remoteKey, remoteQuery } from "./remoteReads";
import { queryClient, useDrawnWithChanges } from "./queries";
import { EmptyState } from "./ui/EmptyState";
import { showError, useErrorPopup } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";
import { RightClickMenus } from "./RightClickMenu";
import { SpecView } from "./SpecView";
import { MessageList, ReplyPending } from "./ThreadView";
import { UserBubble } from "./UserBubble";
import { Remote } from "./Widget";

const noop = () => {};
const nothing = () => Promise.reject(new Error("Only its creator can change it."));

const asThread = (task: RemoteTask, chat: RemoteChat): Thread => ({
  id: chat.id,
  projectId: task.projectId,
  worktreePath: null,
  worktreeLabel: "",
  title: chat.title,
  createdAt: chat.messages.at(0)?.createdAt ?? task.createdAt,
  updatedAt: task.updatedAt,
  mode: chat.mode ?? "chat",
  messages: chat.messages,
});

function useRemoteChats(task: RemoteTask, viewer: string) {
  const { data: chats, error } = useQuery({
    ...remoteQuery(task, viewer),
    staleTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: ({ state }) => {
      if (state.error || state.data?.some((chat) => chat.outbox?.some((row) => row.status === "pending" || row.status === "accepted"))) return 5000;
      return 60_000;
    },
  });
  useErrorPopup(error, "Couldn’t load this session");
  // The message subscription has one filter per chat. Rebuild it when an agent appears or disappears.
  const chatIds = chats?.map((chat) => chat.id).join(",");
  const { id: taskId, teamId } = task;
  useEffect(() => {
    const queryKey = remoteKey({ id: taskId, teamId }, viewer);
    let loading = false;
    let dirty = false;
    // Let a slow fetch finish instead of repeatedly cancelling it during streaming.
    // If it started before the notification it needs one trailing refresh.
    const refresh = async () => {
      loading = true;
      dirty = queryClient.isFetching({ queryKey }) > 0;
      for (;;) {
        await queryClient.refetchQueries({ queryKey }, { cancelRefetch: false });
        if (!dirty) break;
        dirty = false;
      }
      loading = false;
    };
    const off = on("cloud:task-changed", (id) => {
      if (id !== taskId) return;
      if (loading) dirty = true;
      else void refresh();
    });
    void api.watchRemoteTask(taskId, chatIds ? chatIds.split(",") : []).catch(noop);
    return () => {
      off();
      dirty = false;
      void api.watchRemoteTask(null, []).catch(noop);
    };
  }, [taskId, teamId, viewer, chatIds]);
  return chats;
}

function remoteTabs(chats: RemoteChat[], shownId: string | null) {
  const manager = chats.find((c) => c.kind === "manager") ?? chats.at(0);
  const agents = chats.filter((c) => c.kind === "agent");
  const shown = chats.find((c) => c.id === shownId) ?? manager;
  return { manager, agents, shown };
}

interface PageProps {
  task: RemoteTask;
  viewer: string;
  shownId: string | null;
  setShownId: (chatId: string | null) => void;
  crumb: ReactNode;
  setup: ReactNode;
}

/** Its find's own, each of its tabs' (docs/design.md, Find). */
const findKey = (task: RemoteTask, shown: RemoteChat | undefined) => `remote:${task.id}:${shown?.id ?? ""}`;

/** The host owns the transcript. Pending requests are private and declined requests are visible to the team. */
export function RemoteTaskPage({ task, viewer, shownId, setShownId, crumb, setup }: PageProps) {
  const chats = useRemoteChats(task, viewer);
  const { manager, agents, shown } = remoteTabs(chats ?? [], shownId);
  const empty = chats?.length === 0;
  const kept = useKeptChats(shown?.id, chats ?? []);
  const transcripts = useSpecTranscripts();
  const spec = manager?.kind === "manager" && manager.mode === "spec";
  const tab = spec ? "spec" : "chat";
  const pickMain = () => setShownId(null);
  return (
    <div className="remote-task" data-title={task.title}>
      <header className="bar page-title">
        {crumb}
        <NameIn id={task.id} className="bar-title" text={task.title} />
      </header>
      <header className="bar main-header">
        <MainTabs
          manager
          mode={tab}
          view={shown && shown !== manager ? agentTabValue(shown.id) : tab}
          onChange={pickMain}
          onClose={null}
          menu={spec ? transcripts.menu(manager.id, pickMain) : undefined}
          agents={agents.map((chat, i) => ({ key: chat.id, label: `Agent ${i + 1}`, onPick: () => setShownId(chat.id) }))}
        />
      </header>
      <Find id={findKey(task, shown)} region="main" />
      <div className="thread">
        <ChatPlace chats={kept} id={shown?.id} focus={!!task.canMessage} />
        <KeptChats {...kept}>
          {(id) => {
            const chat = chats?.find((c) => c.id === id);
            if (!chat) return null;
            const showSpec = spec && chat === manager && !transcripts.shown.get(id);
            // A lone chat can be working before it shares any text. With several, only mark the chat actually streaming.
            const thinking = task.status === "working" && (chats?.length === 1 || chat.streaming);
            return (
              <>
                <SharedChat key={showSpec ? "spec" : "chat"} task={task} chat={chat} spec={showSpec} viewer={viewer} thinking={thinking} />
                {task.canMessage && <RemoteComposer viewer={viewer} task={task} chat={chat} />}
              </>
            );
          }}
        </KeptChats>
        {empty && <EmptyState>Nothing shared yet</EmptyState>}
        {/* Messaging a teammate's agent doesn't require a local checkout. */}
        {(!task.canMessage || empty) && setup}
      </div>
    </div>
  );
}

function SharedChat({ task, chat, spec, viewer, thinking }: RemoteProps & { spec: boolean; thinking: boolean }) {
  const messages = useMemo(() => savedLog(chat.messages), [chat.messages]);
  const { scrollRef, contentRef } = useChatScroll(true);
  return (
    <div className="messages" ref={scrollRef}>
      <RightClickMenus>
        {/* What's in it came from them: its visuals aren't drawn here (Widget.tsx). */}
        <Remote.Provider value>
          <div className="messages-inner" ref={contentRef}>
            {spec ? (
              <SpecView thread={asThread(task, chat)} messages={messages} replying={task.status === "working"} requests={[]} onAnswer={noop} onSend={nothing} readOnly />
            ) : (
              <>
                <MessageList messages={messages} spec={chat.kind === "manager" && chat.mode === "spec"} />
                {thinking && <ReplyPending />}
              </>
            )}
            <Outbox task={task} chat={chat} viewer={viewer} />
          </div>
        </Remote.Provider>
      </RightClickMenus>
    </div>
  );
}

type RemoteProps = { task: RemoteTask; chat: RemoteChat; viewer: string };
const statusText = { pending: "Pending", accepted: "Accepted", delivered: "Delivered" };
type Draft = { text: string; saving?: boolean; retry?: { id: string; text: string }; error?: string };
const emptyDraft: Draft = { text: "" };
const draftKey = (viewer: string, chat: string) => ["remote-draft", viewer, chat];
const prepend = (text: string, draft: string) => draft ? `${text}\n${draft}` : text;

/** Realtime can remove the row before the RPC resolves. Keep its words for an idempotent retry if the response is lost. */
type Revocation = { entry: OutgoingMessage; busy: boolean };

function Outbox({ task, chat, viewer }: RemoteProps) {
  const key = ["remote-revoking", viewer, chat.id];
  const { data: attempts = [] } = useQuery<Revocation[]>({ queryKey: key, queryFn: skipToken });
  const entries = chat.outbox ?? [];
  const missing = attempts.filter(({ entry }) => !entries.some((m) => m.id === entry.id) && !chat.messages.some((m) => m.id === entry.id));
  const revoke = async (entry: OutgoingMessage, button: HTMLButtonElement) => {
    if (queryClient.getQueryData<Revocation[]>(key)?.some((a) => a.entry.id === entry.id && a.busy)) return;
    const composer = button.closest(".kept-chat")?.querySelector<HTMLTextAreaElement>(".thread-composer textarea");
    const queryKey = remoteKey(task, viewer);
    const mark = (busy: boolean | null) => queryClient.setQueryData<Revocation[]>(key, (current = []) => {
      const rest = current.filter((a) => a.entry.id !== entry.id);
      return busy === null ? rest : [...rest, { entry, busy }];
    });
    mark(true);
    try {
      await api.revokeTeammateMessage(entry.id);
    } catch (err) {
      mark(false);
      showError("Couldn’t revoke the message", err);
      void queryClient.invalidateQueries({ queryKey });
      return;
    }
    // Read the latest draft only after confirmation. A different tab or account may now be in front.
    queryClient.setQueryData<Draft>(draftKey(viewer, chat.id), (current = emptyDraft) => {
      // A lost send response may have left a retry ID for the now-revoked request.
      const { retry, error, ...draft } = current;
      const kept = retry?.text === entry.text ? draft : current;
      return { ...kept, text: prepend(entry.text, current.text) };
    });
    queryClient.setQueryData<RemoteChat[]>(queryKey, (chats) => chats?.map((c) =>
      c.id === chat.id ? { ...c, outbox: c.outbox?.filter((m) => m.id !== entry.id) ?? [] } : c,
    ));
    mark(null);
    void queryClient.invalidateQueries({ queryKey });
    if (composer?.isConnected && (document.activeElement === button || document.activeElement === document.body)) composer.focus();
  };
  return [...entries, ...missing.map((a) => a.entry)].map((entry) => {
    const attempt = attempts.find((a) => a.entry.id === entry.id);
    const canRevoke = entry.status === "pending" && !!task.canMessage;
    return (
      <div key={entry.id} className="outgoing-request" data-status={entry.status}>
        <OutboxRow entry={entry}>
          {canRevoke && (
            <button type="button" className="button small" disabled={attempt?.busy} onClick={(e) => void revoke(entry, e.currentTarget)}>
              {attempt && !attempt.busy ? "Retry" : "Revoke"}
            </button>
          )}
        </OutboxRow>
      </div>
    );
  });
}

function OutboxRow({ entry, children }: { entry: OutgoingMessage; children: ReactNode }) {
  const { id, text, senderName, viaChat, status } = entry;
  if (status === "declined") return <DeclinedMessage text={text} senderName={senderName} viaChat={viaChat} />;
  const row = status === "pending" ? "message-row pending-request" : "message-row";
  const actions = (
    <div className="message-edit-buttons outgoing-actions">
      <span className="field-about" role="status">{statusText[status]}</span>
      {children}
    </div>
  );
  if (viaChat) return <div className={row}><IncomingMessage viaChat={viaChat} text={text} sender={senderName} hideCopy={!!children} />{actions}</div>;
  return <UserBubble id={id} row={row} hideCopy={!!children} title={null} text={text} sender={senderName} before={actions} />;
}

/** Keep drafts and retry IDs across tab or page changes, scoped to this sender and chat, in this window only. */
function RemoteComposer({ task, chat, viewer }: RemoteProps) {
  const key = draftKey(viewer, chat.id);
  useDrawnWithChanges(key);
  const { data: draft = emptyDraft } = useQuery<Draft>({ queryKey: key, queryFn: skipToken });
  const update = (edit: (current: Draft) => Draft) => void queryClient.setQueryData<Draft>(key, (current = draft) => edit(current));
  const submit = async (text: string) => {
    if (text.length > 16_000) {
      update((current) => ({ ...current, error: "Messages can be up to 16,000 characters." }));
      return;
    }
    const requestId = draft.retry?.text === text ? draft.retry.id : crypto.randomUUID();
    if (task.own) openProject(task.projectId);
    update(() => ({ text: "", saving: true }));
    try {
      const id = await api.sendTeammateMessage(chat.id, text, requestId);
      const queryKey = remoteKey(task, viewer);
      const queued: OutgoingMessage = { id, text, status: "pending" };
      queryClient.setQueryData<RemoteChat[]>(queryKey, (chats) => chats?.map((c) => {
        if (c.id !== chat.id || c.messages.some((m) => m.id === id) || c.outbox?.some((m) => m.id === id)) return c;
        return { ...c, outbox: [...(c.outbox ?? []), queued] };
      }));
      update((current) => ({ text: current.text }));
      void queryClient.invalidateQueries({ queryKey });
    } catch (err) {
      update((current) => ({ text: prepend(draft.text, current.text), error: errorMessage(err), retry: { id: requestId, text } }));
    }
  };
  return (
    <div className="thread-composer">
      <Composer
        draftId={chat.id}
        placeholder={`Message ${task.creatorName}’s agent…`}
        text={draft.text}
        onTextChange={(text) => update((current) => ({ ...current, text }))}
        onSubmit={submit}
        busy={false}
        saving={!!draft.saving}
        error={draft.error ?? null}
        onClearError={() => draft.error && update(({ error: _, ...current }) => current)}
        onAttach={null}
        onRemoveFile={noop}
        onError={noop}
        beside={<span className="field-about" role="status">{draft.saving && "Sending…"}</span>}
        trailing={null}
      />
    </div>
  );
}
