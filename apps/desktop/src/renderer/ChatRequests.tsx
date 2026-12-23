import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, type Ref } from "react";
import type { TeammateRequest, Thread } from "../shared/types";
import { api } from "./api";
import { IncomingMessage } from "./ChatMessage";
import { DeclinedMessage } from "./DeclinedMessage";
import { CopyButton } from "./Markdown";
import { MessageText } from "./MessageText";
import { queryClient, stateKey } from "./queries";
import type { Shell } from "./shell";
import { ActivityDot } from "./stateIcons";
import { showError } from "./ui/ErrorPopups";

/** Notifications point to one request. The sidebar shortcut cycles between chats, including other teams. */
export async function openChatRequest(shell: Shell, id?: string) {
  const { teammateRequests, cloud } = shell.state;
  const chats = [...new Set(teammateRequests.map((r) => r.chatId))];
  const here = chats.findIndex((chat) => chat === shell.thread?.id);
  const next = chats[here + 1] ?? chats.at(0);
  const request = teammateRequests.find((r) => id ? r.id === id : r.chatId === next);
  if (!request) return;
  if (request.teamId !== cloud.currentTeam) {
    await api.switchTeam(request.teamId);
    await queryClient.invalidateQueries({ queryKey: stateKey });
  }
  shell.setSettingsOpen(false);
  shell.setProjectSettingsFor(null);
  shell.setRequestToShow({ id: request.id });
  shell.openThread(request.chatId);
}

/** Declined messages stay above outstanding requests. Only accepted messages enter the agent's transcript. */
export function ChatRequests({ chat, requests, shell }: { chat: Thread; requests: TeammateRequest[]; shell: Shell }) {
  const { requestToShow, setRequestToShow } = shell;
  const { me, currentTeam } = shell.state.cloud;
  const conversation = chat.conversationId ?? chat.id;
  const { data: declined = [] } = useQuery({
    queryKey: ["declined-messages", chat.id, conversation, currentTeam, me?.id],
    queryFn: () => api.declinedMessages(chat.id, conversation),
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!requestToShow || !row.current) return;
    // After ChatPlace has restored the chat's previous scroll position. An arrival alone never moves focus.
    const frame = requestAnimationFrame(() => {
      row.current?.scrollIntoView({ block: "nearest" });
      row.current?.focus({ preventScroll: true });
      // Returning to this tab later should restore the user's place, even if the request is still pending.
      setRequestToShow((current) => current === requestToShow ? undefined : current);
    });
    return () => cancelAnimationFrame(frame);
  }, [requestToShow, setRequestToShow]);
  if (!requests.length && !declined.length) return null;
  // The history read can finish before Realtime removes the same row from the pending inbox.
  const resolved = new Set(declined.map((entry) => entry.id));
  return (
    <div className="steers" aria-label="Chat requests" role="group">
      {declined.map((entry) => <DeclinedMessage key={entry.id} text={entry.text} senderName={entry.senderName ?? "Teammate"} viaChat={entry.viaChat} />)}
      {requests.map((request) => !resolved.has(request.id) && (
        <RequestRow key={request.id} request={request} ref={requestToShow?.id === request.id ? row : null} />
      ))}
    </div>
  );
}

function RequestRow({ request, ref }: { request: TeammateRequest; ref: Ref<HTMLDivElement> }) {
  const respond = useMutation({
    mutationFn: (accept: boolean) => api.respondTeammateMessage(request.id, accept),
    onError: (err) => showError("Couldn’t answer this request", err),
    onSettled: async (_, __, accept) => {
      await queryClient.invalidateQueries({ queryKey: stateKey });
      if (!accept) await queryClient.invalidateQueries({ queryKey: ["declined-messages", request.chatId] });
    },
  });
  return (
    <div className="message-row chat-request pending-request" ref={ref} tabIndex={-1} role="group" aria-label={`Chat request from ${request.senderName}${request.viaChat ? " via agent" : ""}`}>
      <span className="field-about chat-request-about"><ActivityDot activity="asking" />Chat request</span>
      {request.viaChat ? <IncomingMessage viaChat={request.viaChat} sender={request.senderName} text={request.text} defaultOpen hideCopy /> : <MessageText title={null} text={request.text} sender={request.senderName} />}
      <div className="chat-request-actions">
        {!request.viaChat && <CopyButton text={request.text} what="the message" />}
        <button type="button" className="button small" disabled={respond.isPending} onClick={() => respond.mutate(false)}>Decline</button>
        <button type="button" className="button small primary" disabled={respond.isPending} onClick={() => respond.mutate(true)}>Accept</button>
      </div>
    </div>
  );
}
