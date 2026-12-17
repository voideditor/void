import { useQuery } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { RemoteChat, RemoteTask, Thread } from "../shared/types";
import { api, on } from "./api";
import { agentTabValue, MainTabs } from "./ChatTabs";
import { useChatScroll } from "./chatScroll";
import { ChatPlace, KeptChats, useKeptChats } from "./KeptChats";
import { queryClient } from "./queries";
import { EmptyState } from "./ui/EmptyState";
import { useErrorPopup } from "./ui/ErrorPopups";
import { NameIn } from "./ui/NameIn";
import { RightClickMenus } from "./RightClickMenu";
import { SpecView } from "./SpecView";
import { MessageList } from "./ThreadView";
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
  mode: "spec",
  messages: chat.messages,
});

/** Someone else's task shared with the team, read only and followed while it shows: its code is on their computer. */
export function RemoteTaskPage({ task, crumb, back }: { task: RemoteTask; crumb: ReactNode; back: ReactNode }) {
  const { data: chats, error } = useQuery({ queryKey: ["remote-task", task.id], queryFn: () => api.remoteTask(task.id) });
  useErrorPopup(error, "Couldn’t load this task");
  useEffect(() => {
    void api.watchRemoteTask(task.id).catch(noop);
    const off = on("cloud:task-changed", (id) => {
      if (id === task.id) void queryClient.invalidateQueries({ queryKey: ["remote-task", id] });
    });
    return () => {
      off();
      void api.watchRemoteTask(null).catch(noop);
    };
  }, [task.id]);
  const [shownId, setShownId] = useState<string | null>(null);
  const manager = chats?.find((c) => c.kind === "manager") ?? chats?.at(0);
  const agents = chats?.filter((c) => c.kind === "agent") ?? [];
  const shown = chats?.find((c) => c.id === shownId) ?? manager;
  const kept = useKeptChats(shown?.id, chats ?? []);
  return (
    <div className="remote-task" data-title={task.title}>
      <header className="bar page-title">
        {crumb}
        <NameIn id={task.id} className="bar-title" text={task.title} />
      </header>
      <header className="bar main-header">
        {back}
        <MainTabs
          mode="spec"
          view={shown && shown !== manager ? agentTabValue(shown.id) : "spec"}
          onChange={() => setShownId(null)}
          agents={agents.map((chat, i) => ({ key: chat.id, label: `Agent ${i + 1}`, onPick: () => setShownId(chat.id) }))}
        />
      </header>
      <div className="thread">
        <ChatPlace chats={kept} id={shown?.id} focus={false} />
        <KeptChats {...kept}>
          {(id) => {
            const chat = chats?.find((c) => c.id === id);
            return chat && <SharedChat task={task} chat={chat} manager={chat === manager} />;
          }}
        </KeptChats>
        {chats?.length === 0 && <EmptyState>Nothing shared yet</EmptyState>}
      </div>
    </div>
  );
}

function SharedChat({ task, chat, manager }: { task: RemoteTask; chat: RemoteChat; manager: boolean }) {
  const messages = useMemo((): UIMessage[] => chat.messages.map((m) => ({ id: m.id, role: m.role, parts: m.parts ?? [{ type: "text", text: m.text }] })), [chat]);
  const { scrollRef, contentRef } = useChatScroll(true);
  return (
    <div className="messages" ref={scrollRef}>
      <RightClickMenus>
        {/* What's in it came from them: its visuals aren't drawn here (Widget.tsx). */}
        <Remote.Provider value>
          <div className="messages-inner" ref={contentRef}>
            {manager ? (
              <SpecView thread={asThread(task, chat)} messages={messages} replying={task.status === "working"} requests={[]} onAnswer={noop} onSend={nothing} readOnly />
            ) : (
              <MessageList messages={messages} />
            )}
          </div>
        </Remote.Provider>
      </RightClickMenus>
    </div>
  );
}
